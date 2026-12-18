// Mutfak yapılandırması — TEK KAYNAK (single source of truth).
//
// İki şeyi tanımlar:
//  1) İSTASYON YÖNLENDİRME: hangi menü kategorisi hangi mutfak istasyonuna gider
//     (lahmacun → Fırın, kebap → Izgara …). Mutfak fişi bu haritaya göre bölünür.
//  2) PİŞİRME TERCİHLERİ: her kategoriye özel hızlı not çipleri (Pişirme/Acı/…)
//     ki garson toplu siparişte tercihleri tek tek söylemeden işaretleyebilsin.
//
// Bu modül hem sipariş ekranında (AdisyonClient) hem mutfak fişinde (MutfakFisi)
// kullanılır; ayar değişikliği tek yerden yapılır.

import { icerikAnahtari, type MenuKalemi } from './set-menu';

// --- 1) İSTASYONLAR ---------------------------------------------------------

export type Istasyon = {
  key: string;
  ad: string; // fişte/başlıkta görünen ad
  ikon: string; // emoji rozet
  // Mutfak ekranı pasiftir (kimse "hazır" işaretlemez): kalem siparişe girdikten
  // bu kadar dk sonra ekrandan kendiliğinden düşer ("Ekrandan düşenler"e iner).
  // Fırın (lahmacun/pide) ızgaradan hızlı çıkar; her istasyon kendi süresiyle.
  ekranDk: number;
};

// Bu istasyonlar MUTFAK EKRANI (KDS) içindir. Fiş YAZICISI ayrı yönetilir:
// paket sisteminin (take-away-system) Ayarlar → İstasyonlar ekranında — bkz.
// FisIstasyonu aşağıda ve src/lib/paket-fis.ts.

export const ISTASYONLAR: Record<string, Istasyon> = {
  izgara: { key: 'izgara', ad: 'Izgara', ikon: '🔥', ekranDk: 25 },
  firin: { key: 'firin', ad: 'Fırın', ikon: '🫓', ekranDk: 15 },
  ocak: { key: 'ocak', ad: 'Ocak', ikon: '🍳', ekranDk: 15 },
};

// İstasyon çıktı sırası — fişte üstten alta bu sırayla basılır.
export const ISTASYON_SIRA = ['izgara', 'firin', 'ocak'];

// Menü kategorisi → istasyon anahtarı. Burada olmayan kategori (içecek, tatlı…)
// mutfağa GİTMEZ; mutfak fişinde görünmez (bar/servis işi).
export const KATEGORI_ISTASYON: Record<string, string> = {
  kebap: 'izgara',
  durum: 'izgara', // dürümler de ızgaradan
  kilo: 'izgara',
  lahmacun: 'firin',
  pide: 'firin', // pideler fırından
  tatli: 'firin', // tatlılar (künefe vb.) fırından — mutfakta görünür
  corba: 'ocak',
};

// Bir kategori mutfağa gidiyor mu? (içecek/tatlı → false)
export function mutfagaGider(kategori: string | undefined): boolean {
  return !!kategori && kategori in KATEGORI_ISTASYON;
}

// Kategorinin istasyonu (yoksa null).
export function istasyonBul(kategori: string | undefined): Istasyon | null {
  if (!kategori) return null;
  const key = KATEGORI_ISTASYON[kategori];
  return key ? ISTASYONLAR[key] : null;
}

// Fiş basan istasyon — paket sisteminin Ayarlar → İstasyonlar ekranında
// bilgisayar+yazıcı seçilmiş olanlar (GET /api/pos/istasyonlar). Ürün id'leri ve
// kategoriler iki sistemde aynı (menü oradan senkronlanır).
export type FisIstasyonu = {
  id: string;
  ad: string; // "Fırın"
  kategoriler: string[];
  urunler: string[]; // tek tek atanmış ürün id'leri — kategoriden önce gelir
};

// Ürünün fişi hangi istasyondan çıkar (paket sistemiyle aynı kural: önce ürün,
// sonra kategori). null = fiş basmaz (yalnız mutfak ekranı / hiç).
// Gönder butonu, sayaç ve "göndermeden çıkma" uyarısı yalnız bunları sayar.
export function fisIstasyonuBul(
  istasyonlar: readonly FisIstasyonu[],
  urunId: string,
  kategori: string | undefined
): FisIstasyonu | null {
  return (
    istasyonlar.find((s) => s.urunler.includes(urunId)) ??
    (kategori ? istasyonlar.find((s) => s.kategoriler.includes(kategori)) : undefined) ??
    null
  );
}

// Satırdan henüz yazıcıya basılmamış adet. gonderilenAdet null = özellik öncesi
// kayıt → tamamı gönderilmiş sayılır (bkz. schema AdisyonKalem.gonderilenAdet).
export function gonderilmemisAdet(k: { adet: number; gonderilenAdet: number | null }): number {
  return Math.max(0, k.adet - (k.gonderilenAdet ?? k.adet));
}

// Basılmış (fişli) bir kalem düzenlenince/silinince ne olur — TEK KARAR
// (sunucu fişi basar, istemci sayacı aynı kuralla optimistik günceller):
//  · sil                    → basılan adet kadar İPTAL fişi
//  · not/porsiyon/set menü içeriği değişti → eski→yeni DEĞİŞİKLİK fişi; YALNIZ basılmış adet için —
//                             basılmamış adet garson fiş butonuna basınca çıkar
//  · adet basılanın altına  → fark kadar İPTAL fişi
//  · adet arttı / aynı      → fiş yok; artan fark sonraki "Gönder"de basılır
export type BasimKarari = {
  gonderilenAdet: number; // satıra yazılacak yeni değer
  fis: null | { tur: 'iptal'; adet: number } | { tur: 'degisiklik' };
};

export function duzenlemeBasimKarari(
  eski: {
    adet: number;
    porsiyon: number;
    not: string | null;
    gonderilenAdet: number | null;
    menuIcerik?: MenuKalemi[] | null;
  },
  // null = sil
  yeni: { adet: number; porsiyon: number; not: string | null; menuIcerik?: MenuKalemi[] | null } | null
): BasimKarari {
  const basilmis = eski.gonderilenAdet ?? eski.adet;
  if (basilmis <= 0) return { gonderilenAdet: 0, fis: null };
  if (!yeni) return { gonderilenAdet: 0, fis: { tur: 'iptal', adet: basilmis } };
  if (
    yeni.porsiyon !== eski.porsiyon ||
    (yeni.not ?? null) !== (eski.not ?? null) ||
    icerikAnahtari(yeni.menuIcerik) !== icerikAnahtari(eski.menuIcerik)
  ) {
    return { gonderilenAdet: Math.min(yeni.adet, basilmis), fis: { tur: 'degisiklik' } };
  }
  if (yeni.adet < basilmis) {
    return { gonderilenAdet: yeni.adet, fis: { tur: 'iptal', adet: basilmis - yeni.adet } };
  }
  return { gonderilenAdet: basilmis, fis: null };
}

// --- 2) PİŞİRME TERCİHLERİ (kategori bazlı çipler) ---------------------------

export type MutfakGrubu = {
  baslik: string;
  secenekler: string[];
  tekli?: boolean; // true = tek seç (Pişirme/Acı gibi); false = çoklu
};

// Kategoriye özel tercih grupları. Kebap ve lahmacun ayrıntılı; diğer mutfak
// kategorileri (dürüm/pide/çorba…) temel grubu kullanır.
const TEMEL: MutfakGrubu[] = [
  { baslik: 'Acı', secenekler: ['Acısız', 'Az acılı', 'Acılı'], tekli: true },
  { baslik: 'Servis', secenekler: ['Ekstra ekmek', 'Servis sonra'] },
];

const GRUPLAR: Record<string, MutfakGrubu[]> = {
  kebap: [
    { baslik: 'Pişirme', secenekler: ['Az pişmiş', 'Orta', 'İyi pişmiş', 'Çok pişmiş'], tekli: true },
    { baslik: 'Acı', secenekler: ['Acısız', 'Az acılı', 'Acılı', 'Çok acılı'], tekli: true },
    { baslik: 'Ekmek', secenekler: ['Lavaş', 'Pide', 'Ekstra ekmek', 'Ekmeksiz'], tekli: true },
    { baslik: 'Çıkarılsın', secenekler: ['Soğansız', 'Domatessiz', 'Salatasız', 'Az tuz'] },
    { baslik: 'Yanında', secenekler: ['Pilav', 'Patates', 'Acılı ezme'] },
  ],
  lahmacun: [
    { baslik: 'Acı', secenekler: ['Acısız', 'Acılı', 'Çok acılı'], tekli: true },
    { baslik: 'Soğan', secenekler: ['Soğanlı', 'Soğansız'], tekli: true },
    { baslik: 'Pişirme', secenekler: ['Az pişmiş', 'Normal', 'Çıtır'], tekli: true },
    { baslik: 'Ekstra', secenekler: ['Maydanozsuz', 'Limonsuz', 'Bol maydanoz', 'Dürüm olsun'] },
  ],
};

// Kategorinin tercih gruplarını döndürür (tanımsızsa temel grup).
export function mutfakGruplari(kategori: string | undefined): MutfakGrubu[] {
  if (kategori && GRUPLAR[kategori]) return GRUPLAR[kategori];
  return TEMEL;
}

// Bir seçeneğin hangi tekli (tek-seç) gruba ait olduğunu bulur — çip tıklamada
// aynı gruptaki diğer seçeneği değiştirmek için. (örn. "Acılı" seçilince "Acısız" kalkar)
export function tekliGrupSecenekleri(
  kategori: string | undefined,
  secenek: string
): string[] | null {
  for (const g of mutfakGruplari(kategori)) {
    if (g.tekli && g.secenekler.includes(secenek)) return g.secenekler;
  }
  return null;
}

// notAyikla round-trip'i için: TÜM kategorilerdeki bilinen seçeneklerin birleşimi.
// Kayıtlı not metni bu listeye göre "hazır çip" vs "serbest not" diye ayrılır.
export const TUM_NOT_SECENEKLERI: string[] = [
  ...new Set([
    ...TEMEL.flatMap((g) => g.secenekler),
    ...Object.values(GRUPLAR).flatMap((gs) => gs.flatMap((g) => g.secenekler)),
  ]),
];

// Kayıtlı not metnini bilinen tercih çiplerine ve serbest (özel/alerji) nota ayırır.
// Mutfak ekranı: çipler renkli rozet, serbest not kırmızı uyarı bandı olur.
export function ayirNot(not: string | null): { cipler: string[]; ozel: string | null } {
  if (!not) return { cipler: [], ozel: null };
  const parcalar = not.split(',').map((s) => s.trim()).filter(Boolean);
  const cipler: string[] = [];
  const ozel: string[] = [];
  for (const p of parcalar) (TUM_NOT_SECENEKLERI.includes(p) ? cipler : ozel).push(p);
  return { cipler, ozel: ozel.join(', ') || null };
}
