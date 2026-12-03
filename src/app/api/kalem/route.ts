import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { masaAdisyonuAc } from '@/lib/masa-adisyon';
import { olcumBaslat } from '@/lib/olcum';
import { istektenPorsiyon, porsiyonFiyat, yarimMi } from '@/lib/porsiyon';
import { toplamYenidenHesapla } from '@/lib/hesap';
import { tetikle } from '@/lib/pusher-server';
import { SALON_KANAL, OLAY_MASA, MUTFAK_KANAL, OLAY_MUTFAK } from '@/lib/realtime';

// GERİYE UYUM: güncel istemci bunu ÇAĞIRMAZ — ürünler taslakta birikir ve
// "Gönder" ile tek istekte /api/adisyon/gonder'e gider. Deploy öncesi açık kalmış
// eski tablet sekmeleri için duruyor; tüm cihazlar yenilenince silinebilir.
//
// Adisyona kalem ekle. Porsiyon (½ / 1 / 1½) fiyatı çarpar: birimFiyat tam
// porsiyon fiyatı olarak gelir, satıra tam × porsiyon kilitlenir (SETUP §8).
// adisyonId yoksa masaId ile gelinir: boş masanın İLK ürünü adisyonu AYNI
// transaction'da açar → istemci önce adisyon açmayı bekleyip sonra kalem
// göndermez (iki ardışık ağ turu yerine tek tur).
export async function POST(req: Request) {
  const olcum = olcumBaslat('POST /api/kalem');
  const govde = await req.json();
  const { adisyonId: gelenAdisyonId, masaId, urunId, urunAd, birimFiyat, adet, not } = govde;

  if (
    (typeof gelenAdisyonId !== 'number' && typeof masaId !== 'number') ||
    typeof urunId !== 'string' ||
    typeof urunAd !== 'string' ||
    typeof birimFiyat !== 'number'
  ) {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }

  const p = istektenPorsiyon(govde);
  const fiyat = porsiyonFiyat(birimFiyat, p);
  const adetN = Number(adet) > 0 ? Number(adet) : 1;
  const temizNot = typeof not === 'string' && not.trim() ? not.trim() : null;

  // Eşzamanlılık: kalem ekle + toplam yeniden hesapla tek transaction (SETUP §8B)
  const sonuc = await db.$transaction(async (tx) => {
    const adisyonId =
      typeof gelenAdisyonId === 'number'
        ? gelenAdisyonId
        : (await masaAdisyonuAc(tx, masaId)).id;
    const adisyon = await tx.adisyon.findUnique({
      where: { id: adisyonId },
      select: { masaId: true, durum: true },
    });
    if (!adisyon || adisyon.durum !== 'acik') {
      throw new Error('Açık adisyon bulunamadı');
    }

    // Sade satır = tam porsiyon, not YOK, ikram değil, açık, birleştirmeden gelmemiş.
    // Varsa adedini artır; yoksa yeni satır → "5 lahmacun" tek satırda ×5 olur.
    // NOT: Eşzamanlı create yarışı istemcide sıraya alınarak (serialize) önlenir;
    // bu yüzden burada DB satır kilidine (FOR UPDATE) gerek yok.
    // DİKKAT: "not" alanı Prisma where'de rezerve operatörle çakışır → filtreyi
    // where'e koyma, çekip JS'te `not === null` uygula (motor paniğini önler).
    const sade =
      p === 1 && !temizNot
        ? (
            await tx.adisyonKalem.findMany({
              where: {
                adisyonId,
                urunId,
                porsiyon: 1,
                yarim: false, // eski yarım kayıtlarda porsiyon=1 kalmış olabilir
                ikram: false,
                durum: 'acik',
                kaynakMasa: null,
              },
            })
          ).find((k) => k.not === null) ?? null
        : null;

    let kalemId: number;
    if (sade) {
      const g = await tx.adisyonKalem.update({
        where: { id: sade.id },
        data: {
          adet: sade.adet + adetN, // satırın kilitli fiyatı korunur
          // Özellik öncesi satır (null = tamamı basılmış sayılır): eski adedi
          // "gönderilmiş" diye sabitle → yeni dokunuş Gönder'de fark olarak basılsın.
          ...(sade.gonderilenAdet === null ? { gonderilenAdet: sade.adet } : {}),
        },
        select: { id: true },
      });
      kalemId = g.id;
    } else {
      const y = await tx.adisyonKalem.create({
        data: {
          adisyonId,
          urunId,
          urunAd,
          birimFiyat: fiyat,
          adet: adetN,
          porsiyon: p,
          yarim: yarimMi(p),
          not: temizNot,
          gonderilenAdet: 0, // fişli istasyona henüz basılmadı ("Mutfağa Gönder" basar)
        },
        select: { id: true },
      });
      kalemId = y.id;
    }

    // toplam + etkin indirim ₺'yi birlikte yeniden hesapla (yüzde indirimli
    // masada ürün eklenince indirim de kaymalı — diğer route'larla aynı yol).
    await toplamYenidenHesapla(tx, adisyonId);
    return { masaId: adisyon.masaId, adisyonId, kalemId };
  });
  olcum.adim('db');

  // tetikle cevabı bekletmez (after ile cevaptan sonra yayınlar).
  await tetikle(SALON_KANAL, OLAY_MASA, { masaId: sonuc.masaId });
  await tetikle(MUTFAK_KANAL, OLAY_MUTFAK, {}); // yeni/ek ürün mutfak ekranına düşsün
  // kalemId: istemci optimistik satırın geçici id'sini gerçek id ile değiştirir,
  // böylece yeni eklenen kalem refresh beklemeden düzenlenebilir/silinebilir olur.
  // adisyonId: ilk üründe açılan adisyonu istemci öğrenir (sonraki istekler onu kullanır).
  olcum.logla();
  return NextResponse.json(
    { ok: true, adisyonId: sonuc.adisyonId, kalemId: sonuc.kalemId },
    { headers: { 'Server-Timing': olcum.baslik() } }
  );
}
