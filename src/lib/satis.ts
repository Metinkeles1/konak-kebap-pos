// "Ne sattık?" — bir günde girilen siparişlerin ürün adetleri (gün sonu raporu).
// Kalemin eklendiği ana göre sayılır: açık masalar da dahildir, ödeme beklenmez.
// İptal edilen kalemler zaten silindiği için sayılmaz; ikramlar ayrı tutulur.

import { db } from './db';
import { getKategoriler, grupla } from './menu';
import { kayittanPorsiyon } from './porsiyon';
import { icerikOku, mutfakParcalari } from './set-menu';

export type SatisUrun = {
  urunId: string;
  ad: string;
  adet: number; // satılan (ikram hariç, set menüden çıkanlar dahil)
  yarim: number; // adet'in kaçı yarım porsiyon
  birBucuk: number; // adet'in kaçı bir buçuk porsiyon
  menuden: number; // adet'in kaçı set menü parçası (tutarı menü satırında)
  ikram: number;
  tutar: number; // indirim öncesi ₺
};

export type SatisGrubu = {
  key: string;
  baslik: string;
  adet: number;
  tutar: number;
  urunler: SatisUrun[];
};

export type SatisKalemi = {
  urunId: string;
  urunAd: string;
  birimFiyat: number;
  adet: number;
  porsiyon: number;
  yarim: boolean;
  ikram: boolean;
  menuIcerik: unknown;
};

const topla = (urunler: readonly SatisUrun[], alan: 'adet' | 'tutar') =>
  urunler.reduce((s, u) => s + u[alan], 0);

// Kalemler → kategori grupları. Set menü iki yerde görünür: menünün kendisi (tutarıyla)
// "Set Menüler"de, içindeki ürünler (tutarsız) kendi kategorisinde — "kaç kebap
// çıktı" sorusunun cevabı menüyle satılanları da içersin.
export function satislariGrupla(
  kalemler: readonly SatisKalemi[],
  kategoriler: ReadonlyMap<string, string>
): SatisGrubu[] {
  const urunler = new Map<string, SatisUrun>();
  const ekle = (
    p: { urunId: string; urunAd: string; porsiyon: number },
    adet: number,
    ikram: boolean,
    menuden: boolean,
    tutar: number
  ) => {
    let u = urunler.get(p.urunId);
    if (!u) {
      u = { urunId: p.urunId, ad: p.urunAd, adet: 0, yarim: 0, birBucuk: 0, menuden: 0, ikram: 0, tutar: 0 };
      urunler.set(p.urunId, u);
    }
    if (ikram) {
      u.ikram += adet;
      return;
    }
    u.adet += adet;
    u.tutar += tutar;
    if (p.porsiyon === 0.5) u.yarim += adet;
    if (p.porsiyon === 1.5) u.birBucuk += adet;
    if (menuden) u.menuden += adet;
  };

  const setMenuler = new Set<string>();
  for (const k of kalemler) {
    const satir = { urunId: k.urunId, urunAd: k.urunAd, porsiyon: kayittanPorsiyon(k) };
    ekle(satir, k.adet, k.ikram, false, k.birimFiyat * k.adet);
    const menuIcerik = icerikOku(k.menuIcerik);
    if (!menuIcerik) continue;
    setMenuler.add(k.urunId);
    for (const p of mutfakParcalari({ ...satir, not: null, menuIcerik })) {
      ekle(p, k.adet * p.adet, k.ikram, true, 0);
    }
  }

  const sirali = [...urunler.values()].sort(
    (a, b) => b.adet - a.adet || a.ad.localeCompare(b.ad, 'tr')
  );
  const grup = (key: string, baslik: string, liste: SatisUrun[]): SatisGrubu => ({
    key,
    baslik,
    adet: topla(liste, 'adet'),
    tutar: topla(liste, 'tutar'),
    urunler: liste,
  });
  const menuler = sirali.filter((u) => setMenuler.has(u.urunId));
  const gruplar = grupla(
    sirali
      .filter((u) => !setMenuler.has(u.urunId))
      .map((u) => ({ ...u, category: kategoriler.get(u.urunId) ?? 'diğer' }))
  ).map((g) => grup(g.key, g.baslik, g.urunler));
  return menuler.length > 0 ? [...gruplar, grup('set', 'Set Menüler', menuler)] : gruplar;
}

export async function getSatislar(gte: Date, lt: Date): Promise<SatisGrubu[]> {
  const [kalemler, kategoriler] = await Promise.all([
    db.adisyonKalem.findMany({
      where: { zaman: { gte, lt } },
      orderBy: { id: 'desc' }, // ad değiştiyse en yenisi görünsün
      select: {
        urunId: true,
        urunAd: true,
        birimFiyat: true,
        adet: true,
        porsiyon: true,
        yarim: true,
        ikram: true,
        menuIcerik: true,
      },
    }),
    getKategoriler(),
  ]);
  return satislariGrupla(
    kalemler.map((k) => ({ ...k, birimFiyat: Number(k.birimFiyat) })),
    kategoriler
  );
}
