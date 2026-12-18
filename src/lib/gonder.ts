// "Gönder" — SUNUCU. Garsonun taslak sepeti (henüz kaydedilmemiş ürünler) TEK
// istekte yazılır; garson fiş butonuna bastıysa (fis: true) basılmamış ürünler
// fiş basan istasyonlara (paket sistemi → yazıcı) da gider. Düz kayıt fiş basmaz.
//
// Akış (/api/adisyon/gonder):
//   1) Transaction: idempotency anahtarı (Gonderim) + taslak kalemler + toplam
//      + fiş işaretleri (gonderilenAdet) + fiş giden kutusu (FisGiden) — hepsi
//      birlikte ya da hiç.
//   2) Fiş paket sistemine iletilir. Ulaşılamazsa YALNIZ fiş işaretleri geri
//      alınır: ürünler kayıtlı kalır, "basılmadı" sayılır, sonraki Gönder basar.
//
// Eski /api/mutfak/gonder (geriye uyum) da 1'in fiş kısmını + 2'yi kullanır.

import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import {
  fisIstasyonuBul,
  gonderilmemisAdet,
  istasyonBul,
  ISTASYON_SIRA,
  ISTASYONLAR,
  mutfagaGider,
  type FisIstasyonu,
} from '@/lib/mutfak';
import { istektenPorsiyon, kayittanPorsiyon, porsiyonFiyat, yarimMi } from '@/lib/porsiyon';
import {
  bekleyenFisleriIlet,
  fisBasligi,
  fisKalemi,
  type BirlikteGrup,
  type FisGovdesi,
  type FisKalemi,
  type IstasyonFisi,
} from '@/lib/paket-fis';
import {
  icerikAnahtari,
  icerikOku,
  mutfakParcalari,
  type KalemParcasi,
  type MenuKalemi,
} from '@/lib/set-menu';

// ─── Taslak kalemleri yaz ────────────────────────────────────────────────

export type TaslakGirdi = {
  urunId: string;
  urunAd: string;
  birimFiyat: number; // TAM porsiyon fiyatı (porsiyon burada çarpılır)
  adet: number;
  porsiyon: number;
  ikram: boolean;
  not: string | null;
  menuIcerik: MenuKalemi[] | null; // set menü satırında seçilen parçalar
};

// İstek gövdesindeki bir kalemi doğrular; geçersizse null.
export function taslakGirdisi(x: unknown): TaslakGirdi | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (typeof o.urunId !== 'string' || !o.urunId) return null;
  if (typeof o.urunAd !== 'string' || !o.urunAd) return null;
  if (typeof o.birimFiyat !== 'number' || !(o.birimFiyat >= 0)) return null;
  const adet = Number(o.adet);
  if (!Number.isInteger(adet) || adet < 1 || adet > 999) return null;
  const not = typeof o.not === 'string' && o.not.trim() ? o.not.trim().slice(0, 300) : null;
  const menuIcerik = o.menuIcerik == null ? null : icerikOku(o.menuIcerik);
  if (o.menuIcerik != null && !menuIcerik) return null;
  return {
    urunId: o.urunId,
    urunAd: o.urunAd,
    birimFiyat: o.birimFiyat,
    adet,
    porsiyon: menuIcerik ? 1 : istektenPorsiyon(o), // menüde porsiyon parçadadır
    ikram: o.ikram === true,
    not,
    menuIcerik,
  };
}

// Kalemleri adisyona yazar. Sade satır (tam porsiyon, notsuz, ikramsız, açık,
// birleştirmeden gelmemiş) varsa adedi artar — "5 lahmacun" tek satırda ×5.
// Artan adet "gönderilmemiş" kalır (gonderilenAdet değişmez) → fiş farkı basar.
// Set menüde ayrıca içerik de aynı olmalı.
// guncelFiyat: menüde varsa GÜNCEL fiyat (istemcideki eski sayfa fiyatı değil).
export async function taslakKalemleriYaz(
  tx: Prisma.TransactionClient,
  adisyonId: number,
  kalemler: TaslakGirdi[],
  guncelFiyat: (k: TaslakGirdi) => number | undefined
): Promise<void> {
  for (const k of kalemler) {
    const tam = guncelFiyat(k) ?? k.birimFiyat;
    const sadeMi = k.porsiyon === 1 && !k.not && !k.ikram;
    // DİKKAT: "not" alanı Prisma where'de rezerve operatörle çakışır → filtreyi
    // where'e koyma, çekip JS'te `not === null` uygula (motor paniğini önler).
    const sade = sadeMi
      ? (
          await tx.adisyonKalem.findMany({
            where: {
              adisyonId,
              urunId: k.urunId,
              porsiyon: 1,
              yarim: false, // eski yarım kayıtlarda porsiyon=1 kalmış olabilir
              ikram: false,
              durum: 'acik',
              kaynakMasa: null,
            },
          })
        ).find(
          (r) =>
            r.not === null &&
            icerikAnahtari(icerikOku(r.menuIcerik)) === icerikAnahtari(k.menuIcerik)
        ) ?? null
      : null;

    if (sade) {
      await tx.adisyonKalem.update({
        where: { id: sade.id },
        data: {
          adet: sade.adet + k.adet, // satırın kilitli fiyatı korunur
          // Özellik öncesi satır (null = tamamı basılmış): eski adedi sabitle.
          ...(sade.gonderilenAdet === null ? { gonderilenAdet: sade.adet } : {}),
        },
      });
    } else {
      await tx.adisyonKalem.create({
        data: {
          adisyonId,
          urunId: k.urunId,
          urunAd: k.urunAd,
          birimFiyat: porsiyonFiyat(tam, k.porsiyon),
          adet: k.adet,
          porsiyon: k.porsiyon,
          yarim: yarimMi(k.porsiyon),
          ikram: k.ikram,
          not: k.not,
          ...(k.menuIcerik ? { menuIcerik: k.menuIcerik } : {}),
          gonderilenAdet: 0, // basılmadı; fiş istenince fisHazirla basar
        },
      });
    }
  }
}

// Satırın (set menüyse parçalarının) fiş basan istasyonlara düşen ürünleri.
export function fisParcalari(
  k: {
    urunId: string;
    urunAd: string;
    porsiyon: number;
    yarim: boolean;
    not: string | null;
    menuIcerik: unknown;
  },
  istasyonlar: readonly FisIstasyonu[],
  katMap: ReadonlyMap<string, string>
): { ist: FisIstasyonu; parca: KalemParcasi }[] {
  return mutfakParcalari({
    ...k,
    porsiyon: kayittanPorsiyon(k),
    menuIcerik: icerikOku(k.menuIcerik),
  }).flatMap((parca) => {
    const ist = fisIstasyonuBul(istasyonlar, parca.urunId, katMap.get(parca.urunId));
    return ist ? [{ ist, parca }] : [];
  });
}

// ─── Fiş: işaretle + giden kutusu ────────────────────────────────────────

export type FisIsareti = { id: number; onceki: number | null; yeni: number };
export type FisHazirlik = { satirId: number | null; isaretler: FisIsareti[] };

// Adisyonun fişli istasyonlara giden kalemlerinden HENÜZ BASILMAMIŞ adetleri
// istasyon başına TEK fişte giden kutusuna (FisGiden) koyar ve satırları
// "basıldı" işaretler. Koşullu updateMany: iki istek aynı anda gelirse satırı
// yalnız biri alır. Transaction içinde çağrılmalı. null = adisyon yok.
export async function fisHazirla(
  tx: Prisma.TransactionClient,
  adisyonId: number,
  istasyonlar: readonly FisIstasyonu[],
  katMap: ReadonlyMap<string, string>
): Promise<FisHazirlik | null> {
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
  const isaretler: FisIsareti[] = [];
  // Bu istasyona bu adisyondan daha önce bir şey basıldı mı → EK SİPARİŞ.
  const dahaOnce = new Set<string>();

  for (const k of a.kalemler) {
    // Set menü satırı birden çok istasyona dağılabilir; hepsi birlikte basılır.
    const parcalar = fisParcalari(k, istasyonlar, katMap);
    if (parcalar.length === 0) continue; // fiş basmayan istasyon (örn. Izgara) → yalnız mutfak ekranı
    if ((k.gonderilenAdet ?? k.adet) > 0) for (const { ist } of parcalar) dahaOnce.add(ist.id);

    const fark = gonderilmemisAdet(k);
    if (fark <= 0) continue;
    const { count } = await tx.adisyonKalem.updateMany({
      where: { id: k.id, adet: k.adet, gonderilenAdet: k.gonderilenAdet },
      data: { gonderilenAdet: k.adet },
    });
    if (count !== 1) continue; // başka cihaz az önce gönderdi / satır değişti
    isaretler.push({ id: k.id, onceki: k.gonderilenAdet, yeni: k.adet });

    for (const { ist, parca } of parcalar) {
      const f = fisler.get(ist.id) ?? { istasyonId: ist.id, tur: 'siparis', kalemler: [] };
      fisler.set(ist.id, f);
      f.kalemler.push(fisKalemi({ ...parca, kaynakMasa: k.kaynakMasa, adet: fark * parca.adet }));
    }
  }
  if (fisler.size === 0) return { satirId: null, isaretler };

  for (const f of fisler.values()) if (dahaOnce.has(f.istasyonId)) f.tur = 'ek';
  const simdi = new Date();
  const birlikte = birlikteCikacaklar(a.kalemler, istasyonlar, katMap, simdi.getTime());
  const govde: FisGovdesi = {
    ...fisBasligi(a),
    zaman: simdi.toISOString(),
    fisler: [...fisler.values()],
    ...(birlikte.length ? { birlikte } : {}),
  };
  const satir = await tx.fisGiden.create({
    data: {
      govde: govde as unknown as Prisma.InputJsonValue,
      ozet: `${govde.masa} · gönder`,
    },
  });
  return { satirId: satir.id, isaretler };
}

// Masanın fiş BASMAYAN istasyonlarda (örn. Izgara — yalnız mutfak ekranı) hâlâ
// hazırlanan ürünleri. Fırın fişinin altına "IZGARAYI BEKLE" kutusuyla
// basılır: lahmacun kebabı bekleyip onunla sıcak çıksın. "Hâlâ hazırlanıyor" =
// mutfak ekranındaki kuralın aynısı (eklendikten sonra istasyonun ekranDk'sı
// dolmadı) — ekranla fiş aynı şeyi söyler. Fiş basan istasyonların ürünleri
// buraya girmez: aynı gönderimdeyse kendi fişleri zaten "birlikte" listelenir.
function birlikteCikacaklar(
  kalemler: {
    urunId: string;
    urunAd: string;
    adet: number;
    porsiyon: number;
    yarim: boolean;
    not: string | null;
    zaman: Date;
    mutfakDurum: string | null;
    menuIcerik: Prisma.JsonValue;
  }[],
  istasyonlar: readonly FisIstasyonu[],
  katMap: ReadonlyMap<string, string>,
  simdi: number
): BirlikteGrup[] {
  const gruplar = new Map<string, FisKalemi[]>();
  for (const k of kalemler) {
    if (k.mutfakDurum === 'alindi') continue;
    for (const p of mutfakParcalari({
      ...k,
      porsiyon: kayittanPorsiyon(k),
      menuIcerik: icerikOku(k.menuIcerik),
    })) {
      const kat = katMap.get(p.urunId);
      if (!mutfagaGider(kat) || fisIstasyonuBul(istasyonlar, p.urunId, kat)) continue;
      const ist = istasyonBul(kat);
      if (!ist || simdi - k.zaman.getTime() >= ist.ekranDk * 60_000) continue;
      const liste = gruplar.get(ist.key) ?? [];
      gruplar.set(ist.key, liste);
      liste.push(fisKalemi({ ...p, adet: k.adet * p.adet }));
    }
  }
  return ISTASYON_SIRA.filter((key) => gruplar.has(key)).map((key) => ({
    ad: ISTASYONLAR[key].ad,
    kalemler: gruplar.get(key)!,
  }));
}

export type Yazdirma =
  | { durum: 'basildi'; basilan: { istasyon: string; adet: number }[] }
  | { durum: 'bos' } // basılacak fişli ürün yoktu
  | { durum: 'yok' } // fiş basan istasyon tanımlı değil
  | { durum: 'hata'; hata: string };

// Hazırlanan fişi paket sistemine iletir. İletilemezse fiş satırını siler ve
// işaretleri geri alır → ürünler "basılmadı" kalır, sonraki Gönder yeniden basar.
export async function fisIlet(h: FisHazirlik): Promise<Yazdirma> {
  if (h.satirId === null) return { durum: 'bos' };

  // Önce bekleyen (önceki iptal vb.) sonra bu fiş — sırayla.
  const iletilen = await bekleyenFisleriIlet();
  const sonuc = iletilen.get(h.satirId);
  if (sonuc) {
    return {
      durum: 'basildi',
      basilan: sonuc.basilan.map((b) => ({ istasyon: b.ad, adet: b.adet })),
    };
  }

  // İletilemedi → geri al. Satırı silebildiysek bizimdi; silemediysek başka bir
  // istek onu az önce iletti (basılmış say).
  const geriAlindi = await db.$transaction(async (tx) => {
    const { count } = await tx.fisGiden.deleteMany({ where: { id: h.satirId! } });
    if (count === 0) return false;
    for (const x of h.isaretler) {
      await tx.adisyonKalem.updateMany({
        where: { id: x.id, gonderilenAdet: x.yeni },
        data: { gonderilenAdet: x.onceki },
      });
    }
    return true;
  });
  if (!geriAlindi) return { durum: 'basildi', basilan: [] };
  return {
    durum: 'hata',
    hata: 'Fiş yazıcıya iletilemedi — internet bağlantısını kontrol edip fiş butonuna tekrar bas.',
  };
}
