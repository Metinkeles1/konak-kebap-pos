// Porsiyon çarpanı: yarım (0.5), tam (1), bir buçuk (1.5). Yalnız menüde
// `portionable` olan ürünlerde seçilebilir. Satırın birimFiyat'ı = tam fiyat ×
// porsiyon (kalem eklenirken/düzenlenirken kilitlenir).
export const PORSIYONLAR = [0.5, 1, 1.5] as const;
export type Porsiyon = (typeof PORSIYONLAR)[number];

// İstemciden gelen değeri doğrular; geçersizse tam porsiyon.
export function porsiyonNormalize(v: unknown): Porsiyon {
  return PORSIYONLAR.find((p) => p === v) ?? 1;
}

// İstek gövdesinden porsiyon. GERİYE UYUM: deploy öncesi yüklenmiş açık tablet
// sekmeleri (eski JS) `porsiyon` yerine `yarim: true` gönderir — yok sayılırsa
// yarım porsiyon TAM fiyattan kaydedilirdi.
export function istektenPorsiyon(govde: { porsiyon?: unknown; yarim?: unknown }): Porsiyon {
  if (govde.porsiyon !== undefined) return porsiyonNormalize(govde.porsiyon);
  return govde.yarim === true ? 0.5 : 1;
}

// DB kaydından porsiyon. `yarim` kolonu porsiyon alanından ÖNCEKİ kayıtlar için
// tutulur (kolonu düşürmek deploy'daki `prisma db push`'u veri kaybı yüzünden
// durdurur). Yeni yazımlar ikisini senkron yazar (yarimMi), eski yarım satırlarda
// porsiyon varsayılan 1 kaldığı için yarim=true önceliklidir.
export function kayittanPorsiyon(k: { yarim: boolean; porsiyon: number }): Porsiyon {
  return k.yarim ? 0.5 : porsiyonNormalize(k.porsiyon);
}

// DB'ye porsiyonla birlikte yazılacak eski `yarim` bayrağı.
export function yarimMi(p: number): boolean {
  return p === 0.5;
}

// Porsiyonun fiyatı (kuruş hassasiyetinde yuvarlanır).
export function porsiyonFiyat(tamFiyat: number, p: number): number {
  return Math.round(tamFiyat * p * 100) / 100;
}

// Satırın kilitli birimFiyat'ından tam porsiyon fiyatı (düzenlemede baz).
export function tamFiyat(birimFiyat: number, p: number): number {
  return Math.round((birimFiyat / p) * 100) / 100;
}

// Kısa rozet (sepet/menü): ½ · 1½ — tam porsiyonda null.
export function porsiyonRozet(p: number): string | null {
  return p === 0.5 ? '½' : p === 1.5 ? '1½' : null;
}

// Yazılı etiket (fiş/mutfak/geçmiş) — tam porsiyonda null.
export function porsiyonEtiket(p: number): string | null {
  return p === 0.5 ? 'Yarım' : p === 1.5 ? '1,5 Porsiyon' : null;
}
