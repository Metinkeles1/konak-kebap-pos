import { after, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { getMenu } from '@/lib/menu';
import { duzenlemeBasimKarari, fisIstasyonuBul, istasyonBul, mutfagaGider } from '@/lib/mutfak';
import {
  bekleyenFisleriIlet,
  fisBasligi,
  fisIstasyonlari,
  fisKalemi,
  type FisGovdesi,
  type IstasyonFisi,
} from '@/lib/paket-fis';
import { istektenPorsiyon, kayittanPorsiyon, porsiyonFiyat, yarimMi } from '@/lib/porsiyon';
import { kapatKontrol, toplamYenidenHesapla } from '@/lib/hesap';
import { tetikle } from '@/lib/pusher-server';
import {
  OLAY_ADISYON_KAPANDI,
  OLAY_MASA,
  SALON_KANAL,
  MUTFAK_KANAL,
  OLAY_MUTFAK,
  OLAY_MUTFAK_IPTAL,
} from '@/lib/realtime';

// Mevcut kalemi güncelle (adet / porsiyon / ikram / not) veya sil.
// Porsiyon fiyatı çarpar (birimFiyat tam porsiyon fiyatı gelir), ikram = toplama 0
// (SETUP §8). Tekrar dokununca
// adet artırmak için de kullanılır. Silinen kalem Iptal olarak kaydedilir (denetim).
// Toplam/indirim yeniden hesaplanır; KALAN<=0 olursa adisyon kapanır (kapatKontrol).
//
// FİŞ BASAN İSTASYON (paket sistemi → Ayarlar → İstasyonlar, örn. Fırın):
// basılmış (gonderilenAdet) bir kalem silinir/azaltılırsa fark kadar İPTAL
// fişi; notu/porsiyonu değişirse eski→yeni DEĞİŞİKLİK fişi ANINDA basılır
// (fırıncı boşuna yapmasın). Henüz gönderilmemiş adet için fiş çıkmaz — zaten
// basılmadı. Fiş, kalem güncellemesiyle aynı transaction'da giden kutusuna
// (FisGiden) yazılır ve yanıttan sonra paket sistemine iletilir (bkz. paket-fis.ts).
export async function POST(req: Request) {
  const govde = await req.json();
  const { kalemId, sil, birimFiyat, adet, ikram, not } = govde;
  // İptal sebebi — isteğe bağlı (garson ekranı artık sormuyor; gelirse kaydedilir).
  const sebep =
    typeof govde.sebep === 'string' && govde.sebep.trim() ? govde.sebep.trim().slice(0, 100) : null;

  if (typeof kalemId !== 'number') {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }
  // İkisi de cache'li. istasyonlar null = paket sistemine şu an ulaşılamıyor →
  // fiş kararı verilmez (gonderilenAdet'e dokunulmaz), düzenleme yine kaydolur.
  const [menu, istasyonlar] = await Promise.all([getMenu(), fisIstasyonlari()]);
  const katBul = (urunId: string) => menu.find((u) => u.id === urunId)?.category;

  const sonuc = await db.$transaction(async (tx) => {
    const kalem = await tx.adisyonKalem.findUnique({
      where: { id: kalemId },
      select: {
        adisyonId: true,
        durum: true,
        urunId: true,
        urunAd: true,
        birimFiyat: true,
        adet: true,
        ikram: true,
        porsiyon: true,
        yarim: true,
        not: true,
        kaynakMasa: true,
        gonderilenAdet: true,
        adisyon: { select: { tip: true, masa: { select: { ad: true } }, etiket: true } },
      },
    });
    if (!kalem) throw new Error('Kalem bulunamadı');
    if (kalem.durum !== 'acik') throw new Error('Ödenmiş kalem değiştirilemez');
    const adisyonId = kalem.adisyonId;

    const adetN = Number(adet) > 0 ? Number(adet) : 1;
    // Mutfak iptal/azaltma uyarısı için bilgi (kategori kontrolü tx dışında).
    const iptalBilgi = {
      urunId: kalem.urunId,
      urunAd: kalem.urunAd,
      masaAd: kalem.adisyon.masa?.ad ?? kalem.adisyon.etiket ?? 'Gel-Al',
      sil: !!sil,
      eksilen: sil ? kalem.adet : kalem.adet - adetN, // kaç adet düştü
    };

    // --- Fiş basan istasyon: basılmış adet değiştiyse İPTAL / DEĞİŞİKLİK fişi ---
    const fisIst = istasyonlar ? fisIstasyonuBul(istasyonlar, kalem.urunId, katBul(kalem.urunId)) : null;
    const yeniPorsiyon = istektenPorsiyon(govde);
    const yeniNot = typeof not === 'string' && not.trim() ? not.trim() : null;
    const eskiPorsiyon = kayittanPorsiyon(kalem);
    // Güncellemede yazılacak gonderilenAdet (fiş basmayan istasyonda dokunulmaz).
    let yeniBasilmis: number | undefined;
    let fisVar = false;
    if (fisIst) {
      const karar = duzenlemeBasimKarari(
        { adet: kalem.adet, porsiyon: eskiPorsiyon, not: kalem.not, gonderilenAdet: kalem.gonderilenAdet },
        sil ? null : { adet: adetN, porsiyon: yeniPorsiyon, not: yeniNot }
      );
      yeniBasilmis = karar.gonderilenAdet;
      const eski = (n: number) =>
        fisKalemi({ ...kalem, adet: n, porsiyon: eskiPorsiyon });
      let fis: IstasyonFisi | null = null;
      if (karar.fis?.tur === 'iptal') {
        fis = { istasyonId: fisIst.id, tur: 'iptal', kalemler: [eski(karar.fis.adet)] };
      } else if (karar.fis?.tur === 'degisiklik') {
        fis = {
          istasyonId: fisIst.id,
          tur: 'degisiklik',
          kalemler: [eski(kalem.gonderilenAdet ?? kalem.adet)],
          yeni: [fisKalemi({ ...kalem, adet: karar.gonderilenAdet, porsiyon: yeniPorsiyon, not: yeniNot })],
        };
      }
      if (fis) {
        const fg: FisGovdesi = {
          ...fisBasligi(kalem.adisyon),
          zaman: new Date().toISOString(),
          fisler: [fis],
        };
        await tx.fisGiden.create({
          data: {
            govde: fg as unknown as Prisma.InputJsonValue,
            ozet: `${fg.masa} · ${fisIst.ad} ${fis.tur} ${kalem.urunAd}`,
          },
        });
        fisVar = true;
      }
    }

    if (sil) {
      // İptal izi: ikramsa tutar 0, değilse birimFiyat*adet
      await tx.iptal.create({
        data: {
          adisyonId,
          urunAd: kalem.urunAd,
          adet: kalem.adet,
          tutar: kalem.ikram ? 0 : Number(kalem.birimFiyat) * kalem.adet,
          sebep,
        },
      });
      await tx.adisyonKalem.delete({ where: { id: kalemId } });
    } else {
      if (typeof birimFiyat !== 'number') {
        throw new Error('geçersiz fiyat');
      }
      const p = yeniPorsiyon;
      const fiyat = porsiyonFiyat(birimFiyat, p);
      await tx.adisyonKalem.update({
        where: { id: kalemId },
        data: {
          birimFiyat: fiyat,
          adet: adetN,
          porsiyon: p,
          yarim: yarimMi(p),
          ikram: !!ikram,
          not: yeniNot,
          ...(yeniBasilmis !== undefined ? { gonderilenAdet: yeniBasilmis } : {}),
        },
      });
    }

    await toplamYenidenHesapla(tx, adisyonId);
    const k = await kapatKontrol(tx, adisyonId);
    return { ...k, iptalBilgi, fisVar };
  });

  await tetikle(
    SALON_KANAL,
    sonuc.kapandi ? OLAY_ADISYON_KAPANDI : OLAY_MASA,
    { masaId: sonuc.masaId }
  );
  await tetikle(MUTFAK_KANAL, OLAY_MUTFAK, {}); // kalem değişimi mutfağa yansısın
  // Fiş yanıtı bekletmesin (garson ekranı optimistik); iletilemezse giden
  // kutusunda kalır, sonraki Gönder/düzenlemede sırasıyla yeniden denenir.
  if (sonuc.fisVar) after(() => bekleyenFisleriIlet().then(() => undefined));

  // İptal/azaltma uyarısı — mutfağa gitmiş bir kalem silindiyse/azaltıldıysa
  // mutfak ekranını uyar (israf önleme). İçecek/tatlı gibi mutfağa gitmeyenler atlanır.
  const b = sonuc.iptalBilgi;
  if (b.eksilen > 0) {
    const kat = katBul(b.urunId);
    if (mutfagaGider(kat)) {
      await tetikle(MUTFAK_KANAL, OLAY_MUTFAK_IPTAL, {
        istasyon: istasyonBul(kat)?.key ?? null,
        masaAd: b.masaAd,
        urunAd: b.urunAd,
        adet: b.eksilen,
        tur: b.sil ? 'iptal' : 'azalt',
      });
    }
  }

  return NextResponse.json({ ok: true, kapandi: sonuc.kapandi });
}
