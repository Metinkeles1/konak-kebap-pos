import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { getMenu } from '@/lib/menu';
import { fisIstasyonuBul, gonderilmemisAdet } from '@/lib/mutfak';
import { kayittanPorsiyon } from '@/lib/porsiyon';
import {
  bekleyenFisleriIlet,
  fisBasligi,
  fisIstasyonlariTaze,
  fisKalemi,
  type FisGovdesi,
  type IstasyonFisi,
} from '@/lib/paket-fis';

// "Gönder": adisyonun fiş basan istasyonlara (paket sistemi → Ayarlar →
// İstasyonlar, örn. Fırın) giden kalemlerinden HENÜZ BASILMAMIŞ adetleri
// istasyon başına TEK fişte paket sistemine yollar; fiş kasa PC'deki yazıcı
// programından basılır. Ürün eklemek her dokunuşta kaydolur ama fiş yalnız
// burada çıkar; sonradan eklenenler "EK SİPARİŞ" fişiyle yalnız farkı basar.
//
// 1) Transaction: satırlar koşullu updateMany ile "gönderildi" işaretlenir (iki
//    garson aynı anda basarsa satırı yalnız biri alır) ve fiş giden kutusuna
//    (FisGiden) yazılır — ikisi birlikte ya da hiç.
// 2) Fiş paket sistemine iletilir. Ulaşılamazsa işaret geri alınır, satır
//    silinir ve hata dönülür → ürünler "gönderilmedi" kalır, garson tekrar basar.
export async function POST(req: Request) {
  const { adisyonId } = await req.json().catch(() => ({}));
  if (typeof adisyonId !== 'number') {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }

  // Taze liste: Ayarlar'da az önce yapılan değişiklik bu fişte geçerli olsun.
  let istasyonlar;
  try {
    istasyonlar = await fisIstasyonlariTaze();
  } catch (e) {
    console.error('[mutfak/gonder]', (e as Error).message);
    return NextResponse.json(
      { error: 'Paket sistemine ulaşılamadı — internet bağlantısını kontrol edip tekrar deneyin.' },
      { status: 502 }
    );
  }
  if (istasyonlar.length === 0) {
    return NextResponse.json(
      { error: 'Fiş basan istasyon yok — paket sistemi → Ayarlar → İstasyonlar ekranından yazıcı seçin.' },
      { status: 409 }
    );
  }
  const katMap = new Map((await getMenu()).map((u) => [u.id, u.category]));

  type Isaret = { id: number; onceki: number | null; yeni: number };
  const hazir = await db.$transaction(async (tx) => {
    const a = await tx.adisyon.findUnique({
      where: { id: adisyonId },
      select: {
        tip: true,
        etiket: true,
        masa: { select: { ad: true } },
        kalemler: { orderBy: { id: 'asc' } },
      },
    });
    if (!a) return null;

    const fisler = new Map<string, IstasyonFisi>();
    const isaretler: Isaret[] = [];
    // Bu istasyona bu adisyondan daha önce bir şey basıldı mı → EK SİPARİŞ.
    const dahaOnce = new Set<string>();

    for (const k of a.kalemler) {
      const ist = fisIstasyonuBul(istasyonlar, k.urunId, katMap.get(k.urunId));
      if (!ist) continue; // fiş basmayan istasyon (örn. Izgara) → yalnız mutfak ekranı
      if ((k.gonderilenAdet ?? k.adet) > 0) dahaOnce.add(ist.id);

      const fark = gonderilmemisAdet(k);
      if (fark <= 0) continue;
      const { count } = await tx.adisyonKalem.updateMany({
        where: { id: k.id, adet: k.adet, gonderilenAdet: k.gonderilenAdet },
        data: { gonderilenAdet: k.adet },
      });
      if (count !== 1) continue; // başka cihaz az önce gönderdi / satır değişti
      isaretler.push({ id: k.id, onceki: k.gonderilenAdet, yeni: k.adet });

      const f = fisler.get(ist.id) ?? { istasyonId: ist.id, tur: 'siparis', kalemler: [] };
      fisler.set(ist.id, f);
      f.kalemler.push(fisKalemi({ ...k, adet: fark, porsiyon: kayittanPorsiyon(k) }));
    }
    if (fisler.size === 0) return { satirId: null, isaretler };

    for (const f of fisler.values()) if (dahaOnce.has(f.istasyonId)) f.tur = 'ek';
    const govde: FisGovdesi = {
      ...fisBasligi(a),
      zaman: new Date().toISOString(),
      fisler: [...fisler.values()],
    };
    const satir = await tx.fisGiden.create({
      data: {
        govde: govde as unknown as Prisma.InputJsonValue,
        ozet: `${govde.masa} · gönder`,
      },
    });
    return { satirId: satir.id, isaretler };
  });

  if (hazir === null) {
    return NextResponse.json({ error: 'Adisyon bulunamadı' }, { status: 404 });
  }
  if (hazir.satirId === null) return NextResponse.json({ ok: true, basilan: [] });

  // Önce bekleyen (önceki iptal vb.) sonra bu fiş — sırayla.
  const iletilen = await bekleyenFisleriIlet();
  const sonuc = iletilen.get(hazir.satirId);
  if (sonuc) {
    return NextResponse.json({
      ok: true,
      basilan: sonuc.basilan.map((b) => ({ istasyon: b.ad, adet: b.adet })),
    });
  }

  // İletilemedi → geri al. Satırı silebildiysek bizimdi; silemediysek başka bir
  // istek onu az önce iletti (gönderilmiş say).
  const geriAlindi = await db.$transaction(async (tx) => {
    const { count } = await tx.fisGiden.deleteMany({ where: { id: hazir.satirId! } });
    if (count === 0) return false;
    for (const x of hazir.isaretler) {
      await tx.adisyonKalem.updateMany({
        where: { id: x.id, gonderilenAdet: x.yeni },
        data: { gonderilenAdet: x.onceki },
      });
    }
    return true;
  });
  if (!geriAlindi) return NextResponse.json({ ok: true, basilan: [] });
  return NextResponse.json(
    { error: 'Fiş paket sistemine iletilemedi — internet bağlantısını kontrol edip tekrar deneyin.' },
    { status: 502 }
  );
}
