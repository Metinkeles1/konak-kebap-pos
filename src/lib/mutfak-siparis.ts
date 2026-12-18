// Mutfak ekranı (KDS) veri katmanı — SUNUCU. Açık adisyonların mutfağa giden
// kalemlerini, istasyona/masaya göre çıkarır. AdisyonKalem kategori tutmadığından
// urunId → kategori eşlemesi menüden (getMenu) yapılır; menüde olmayan ürün
// (silinmiş) mutfak ekranına düşmez.

import { db } from '@/lib/db';
import { getMenu } from '@/lib/menu';
import { ayirNot, istasyonBul, mutfagaGider } from '@/lib/mutfak';
import { kayittanPorsiyon } from '@/lib/porsiyon';
import { icerikOku, mutfakParcalari } from '@/lib/set-menu';

// Bir kalemin "ek sipariş" sayılması için ilk kalemden bu kadar sonra eklenmiş
// olması gerekir (ms). Aynı turda girilen kalemler ek sayılmaz.
const EK_ESIK_MS = 90_000;

export type MutfakKalem = {
  id: number; // satır id'si — set menünün parçaları aynı id'yi paylaşır
  anahtar: string; // benzersiz (React listesi)
  urunAd: string;
  adet: number;
  istasyon: string; // istasyon anahtarı: "izgara" | "firin" | "ocak"
  porsiyon: number;
  ikram: boolean;
  cipler: string[]; // tanınan tercihler (Acılı, Orta, Soğansız…)
  menuAd: string | null; // set menünün parçasıysa menünün adı
  ozelNot: string | null; // serbest/özel not (alerji vb.) — uyarı bandı
  ek: boolean; // sonradan eklendi mi
  zaman: string; // ISO — ekrandan düşme süresi (istasyon ekranDk) buradan sayılır
};

export type MutfakSiparis = {
  adisyonId: number;
  masaId: number | null;
  masaAd: string;
  tip: 'masa' | 'gelal';
  acilis: string; // ISO
  kalemler: MutfakKalem[];
};

export async function getMutfakSiparisleri(): Promise<MutfakSiparis[]> {
  const [menu, adisyonlar] = await Promise.all([
    getMenu(),
    db.adisyon.findMany({
      where: { durum: 'acik' },
      include: {
        masa: { select: { id: true, ad: true } },
        kalemler: { orderBy: { id: 'asc' } },
      },
      orderBy: { acilis: 'asc' },
    }),
  ]);

  const katMap = new Map(menu.map((u) => [u.id, u.category]));

  const sonuc: MutfakSiparis[] = [];
  for (const a of adisyonlar) {
    // Bu adisyonun mutfağa giden kalemleri. (mutfakDurum="alindi" eski, elle
    // işaretlemeli sürümden kalma kayıtlardır — gösterilmez.)
    // Set menü satırı ürünlerine açılır: her parça kendi istasyonuna düşer.
    const ham = a.kalemler
      .filter((k) => k.mutfakDurum !== 'alindi')
      .flatMap((k) =>
        mutfakParcalari({
          ...k,
          porsiyon: kayittanPorsiyon(k),
          menuIcerik: icerikOku(k.menuIcerik),
        }).map((p, i) => ({ ...p, i, id: k.id, adet: k.adet * p.adet, ikram: k.ikram, zaman: k.zaman }))
      )
      .filter((p) => mutfagaGider(katMap.get(p.urunId)));
    if (ham.length === 0) continue;

    // Ek sipariş eşiği: bu adisyonun en erken mutfak kalemine göre.
    const ilkZaman = Math.min(...ham.map((k) => k.zaman.getTime()));

    const kalemler: MutfakKalem[] = ham.map((k) => {
      const kat = katMap.get(k.urunId);
      const ist = istasyonBul(kat);
      const { cipler, ozel } = ayirNot(k.not);
      return {
        id: k.id,
        anahtar: `${k.id}:${k.i}`,
        urunAd: k.urunAd,
        adet: k.adet,
        istasyon: ist?.key ?? 'ocak',
        porsiyon: k.porsiyon,
        ikram: k.ikram,
        cipler,
        menuAd: k.menuAd,
        ozelNot: ozel,
        ek: k.zaman.getTime() - ilkZaman > EK_ESIK_MS,
        zaman: k.zaman.toISOString(),
      };
    });

    sonuc.push({
      adisyonId: a.id,
      masaId: a.masaId,
      masaAd: a.masa?.ad ?? a.etiket ?? 'Gel-Al',
      tip: a.tip === 'gelal' ? 'gelal' : 'masa',
      acilis: a.acilis.toISOString(),
      kalemler,
    });
  }
  return sonuc;
}
