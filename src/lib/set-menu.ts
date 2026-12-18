// SET MENÜ (örn. "Ramazan Menüsü": çorba + yarım et + yarım Adana) — TEK KAYNAK.
// Saf modül: hem istemci (sipariş/yönetim ekranı) hem sunucu kullanır.
//
// Tanım (SetMenu): bölümlerden oluşur. Her bölüm menünün bir parçasıdır; tek
// seçenekliyse sabittir, çok seçenekliyse müşteri birini seçer. Biri varsayılandır
// → menüye tek dokunuş varsayılanlarla ekler.
//
// Hesapta menü TEK SATIRDIR (AdisyonKalem: urunId "set:<id>", menuIcerik = seçilen
// parçalar). Ödeme, bölme, taşıma, ikram satır bazlı olduğundan aynen çalışır.
// Mutfak ekranı ve istasyon fişi satırı `mutfakParcalari` ile ürünlerine açar:
// lahmacun fırına, kebap ızgaraya gider.

import { porsiyonEtiket, porsiyonFiyat, porsiyonNormalize } from './porsiyon';

// ─── Tipler ──────────────────────────────────────────────────────────────

export type MenuSecenek = {
  id: string;
  urunId: string;
  urunAd: string; // kopya — ürün menüden kalkarsa yönetimde adı görünsün
  porsiyon: number;
  adet: number;
  ekFiyat: number; // bu seçilirse menü fiyatına eklenir (₺)
};

export type MenuBolum = {
  id: string;
  baslik: string;
  zorunlu: boolean; // false = müşteri istemezse çıkarılabilir
  cikarIndirim: number; // çıkarılınca menü fiyatından düşen ₺
  varsayilanId: string | null; // null = varsayılan olarak menüde yok (isteğe bağlı ek)
  secenekler: MenuSecenek[];
};

export type SetMenuTanim = {
  ad: string;
  ikon: string;
  aciklama: string | null;
  fiyatTip: 'sabit' | 'urunler'; // sabit ₺ | ürünlerin toplamı − yüzde
  fiyat: number; // fiyatTip="sabit"
  indirimYuzde: number; // fiyatTip="urunler"
  aktif: boolean;
  baslangic: string | null; // YYYY-MM-DD (Istanbul), dahil
  bitis: string | null; // YYYY-MM-DD, dahil
  bolumler: MenuBolum[];
};

// satista: aktif + bugün tarih aralığında (sunucuda hesaplanır).
export type SetMenu = SetMenuTanim & { id: number; satista: boolean };

// Satırdaki seçilmiş parça (AdisyonKalem.menuIcerik öğesi) — anlık kopya:
// menü tanımı sonradan değişse/silinse de hesap ve geçmiş bozulmaz.
export type MenuKalemi = {
  bolumId: string;
  secenekId: string;
  urunId: string;
  urunAd: string;
  porsiyon: number;
  adet: number;
  not: string | null;
};

// Ürün adlarını güncel menüden tazeler (paket sisteminde ad değişmiş olabilir).
export function adlariTazele<T extends { bolumler: MenuBolum[] }>(
  m: T,
  urunAdi: (urunId: string) => string | undefined
): T {
  return {
    ...m,
    bolumler: m.bolumler.map((b) => ({
      ...b,
      secenekler: b.secenekler.map((s) => ({ ...s, urunAd: urunAdi(s.urunId) ?? s.urunAd })),
    })),
  };
}

// ─── Kimlik ──────────────────────────────────────────────────────────────

const ONEK = 'set:';
export const setMenuUrunId = (id: number) => `${ONEK}${id}`;
export function setMenuBul<T extends { id: number }>(menuler: readonly T[], urunId: string): T | undefined {
  return urunId.startsWith(ONEK) ? menuler.find((m) => setMenuUrunId(m.id) === urunId) : undefined;
}

export function tarihteGecerli(
  m: Pick<SetMenuTanim, 'baslangic' | 'bitis'>,
  bugun: string // YYYY-MM-DD — bu biçimde metin karşılaştırması tarih sırasıdır
): boolean {
  return (!m.baslangic || bugun >= m.baslangic) && (!m.bitis || bugun <= m.bitis);
}

// ─── İçerik ──────────────────────────────────────────────────────────────

export function secenekKalemi(b: MenuBolum, s: MenuSecenek, not: string | null = null): MenuKalemi {
  return {
    bolumId: b.id,
    secenekId: s.id,
    urunId: s.urunId,
    urunAd: s.urunAd,
    porsiyon: s.porsiyon,
    adet: s.adet,
    not,
  };
}

// Tek dokunuşla eklenecek içerik. Varsayılan ürün tükenmişse bölümdeki ilk satışta
// olan seçenek gelir; zorunlu bölümde hiçbiri yoksa `eksik` o bölümün adıdır.
export function varsayilanIcerik(
  m: Pick<SetMenuTanim, 'bolumler'>,
  satistaMi: (urunId: string) => boolean
): { icerik: MenuKalemi[]; eksik: string | null } {
  const icerik: MenuKalemi[] = [];
  let eksik: string | null = null;
  for (const b of m.bolumler) {
    if (b.varsayilanId === null && !b.zorunlu) continue;
    const s =
      b.secenekler.find((x) => x.id === b.varsayilanId && satistaMi(x.urunId)) ??
      b.secenekler.find((x) => satistaMi(x.urunId));
    if (s) icerik.push(secenekKalemi(b, s));
    else if (b.zorunlu) eksik ??= b.baslik;
  }
  return { icerik, eksik };
}

const yuvarla = (n: number) => Math.round(n * 100) / 100;

// Seçilen içerikle menünün 1 adet fiyatı. İçerik güncel tanımla eşleşmiyorsa
// (bölüm/seçenek silinmiş) ya da ürün fiyatı bilinmiyorsa null → çağıran eldeki
// kilitli fiyatı kullanır.
export function menuBirimFiyat(
  m: Pick<SetMenuTanim, 'bolumler' | 'fiyatTip' | 'fiyat' | 'indirimYuzde'>,
  icerik: readonly MenuKalemi[],
  urunFiyat: (urunId: string) => number | undefined
): number | null {
  let toplam = m.fiyatTip === 'sabit' ? m.fiyat : 0;
  const bulunan = new Set<string>();
  for (const b of m.bolumler) {
    const k = icerik.find((x) => x.bolumId === b.id);
    if (!k) {
      // Ek (varsayılan olarak yok) bölümün seçilmemesi indirim değildir.
      if (b.varsayilanId !== null) toplam -= b.cikarIndirim;
      continue;
    }
    const s = b.secenekler.find((x) => x.id === k.secenekId);
    if (!s || s.urunId !== k.urunId) return null;
    bulunan.add(b.id);
    toplam += s.ekFiyat;
    if (m.fiyatTip === 'urunler') {
      const tam = urunFiyat(s.urunId);
      if (tam === undefined) return null;
      // Tam ₺'ye yuvarlanır: ekran ve fiş kuruş göstermiyor, toplam tutsun.
      toplam += Math.round(porsiyonFiyat(tam, s.porsiyon) * s.adet * (1 - m.indirimYuzde / 100));
    }
  }
  if (icerik.some((k) => !bulunan.has(k.bolumId))) return null;
  return Math.max(0, yuvarla(toplam));
}

// Parçaların tek tek alınsa tutacağı fiyat (yönetimde "müşteri kazancı").
export function ayriFiyat(
  icerik: readonly MenuKalemi[],
  urunFiyat: (urunId: string) => number | undefined
): number {
  return icerik.reduce((s, k) => s + porsiyonFiyat(urunFiyat(k.urunId) ?? 0, k.porsiyon) * k.adet, 0);
}

// İki içerik aynı mı → aynı satırda adet artar. (Postgres jsonb anahtar sırasını
// değiştirir; JSON.stringify karşılaştırması kullanılamaz.)
export function icerikAnahtari(icerik: readonly MenuKalemi[] | null | undefined): string {
  if (!icerik) return '';
  return JSON.stringify(
    icerik.map((k) => [k.bolumId, k.secenekId, k.urunId, k.porsiyon, k.adet, k.not ?? ''])
  );
}

export function parcaMetni(k: Pick<MenuKalemi, 'urunAd' | 'porsiyon' | 'adet' | 'not'>): string {
  const p = porsiyonEtiket(k.porsiyon);
  return `${k.adet > 1 ? `${k.adet}× ` : ''}${p ? `${p} ` : ''}${k.urunAd}${k.not ? ` (${k.not})` : ''}`;
}

export function icerikOzeti(icerik: readonly MenuKalemi[]): string {
  return icerik.map(parcaMetni).join(' + ');
}

// ─── Mutfak: satırı ürünlerine aç ────────────────────────────────────────

export type KalemParcasi = {
  urunId: string;
  urunAd: string;
  porsiyon: number;
  adet: number; // satırın BİR adedindeki miktar
  not: string | null;
  menuAd: string | null; // hangi set menünün parçası (aynı tabak/servis bilgisi)
};

// Normal ürün → kendisi; set menü → parçaları. İstasyon yönlendiren HER yer
// (fiş, mutfak ekranı, sayaçlar) satıra doğrudan değil buna bakmalı.
export function mutfakParcalari(k: {
  urunId: string;
  urunAd: string;
  porsiyon: number;
  not: string | null;
  menuIcerik?: MenuKalemi[] | null;
}): KalemParcasi[] {
  if (!k.menuIcerik) {
    return [{ urunId: k.urunId, urunAd: k.urunAd, porsiyon: k.porsiyon, adet: 1, not: k.not, menuAd: null }];
  }
  return k.menuIcerik.map((p) => ({
    urunId: p.urunId,
    urunAd: p.urunAd,
    porsiyon: p.porsiyon,
    adet: p.adet,
    not: [p.not, k.not].filter(Boolean).join(', ') || null,
    menuAd: k.urunAd,
  }));
}

// `a`da olup `b`de birebir karşılığı olmayan parçalar (değişen/çıkan).
export function parcaFarki(a: readonly KalemParcasi[], b: readonly KalemParcasi[]): KalemParcasi[] {
  const anahtar = (p: KalemParcasi) => JSON.stringify([p.urunId, p.porsiyon, p.adet, p.not ?? '']);
  const kalan = b.map(anahtar);
  return a.filter((p) => {
    const i = kalan.indexOf(anahtar(p));
    if (i < 0) return true;
    kalan.splice(i, 1);
    return false;
  });
}

// ─── Doğrulama (istek gövdesi / DB Json) ─────────────────────────────────

const metin = (v: unknown, enCok: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, enCok) : null;

function tamSayi(v: unknown, min: number, max: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;
}

function tutar(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1_000_000 ? yuvarla(v) : null;
}

// Satır içeriği. null = set menü değil / geçersiz.
export function icerikOku(v: unknown): MenuKalemi[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > 50) return null;
  const sonuc: MenuKalemi[] = [];
  for (const x of v as Record<string, unknown>[]) {
    const bolumId = metin(x?.bolumId, 60);
    const secenekId = metin(x?.secenekId, 60);
    const urunId = metin(x?.urunId, 100);
    const urunAd = metin(x?.urunAd, 200);
    const adet = tamSayi(x?.adet, 1, 99);
    if (!bolumId || !secenekId || !urunId || !urunAd || !adet) return null;
    sonuc.push({
      bolumId,
      secenekId,
      urunId,
      urunAd,
      porsiyon: porsiyonNormalize(x.porsiyon),
      adet,
      not: metin(x.not, 300),
    });
  }
  if (new Set(sonuc.map((k) => k.bolumId)).size !== sonuc.length) return null;
  return sonuc;
}

export function bolumleriOku(v: unknown): MenuBolum[] | null {
  if (!Array.isArray(v) || v.length > 30) return null;
  const sonuc: MenuBolum[] = [];
  for (const b of v as Record<string, unknown>[]) {
    const id = metin(b?.id, 60);
    const baslik = metin(b?.baslik, 60);
    const cikarIndirim = tutar(b?.cikarIndirim ?? 0);
    if (!id || !baslik || cikarIndirim === null || !Array.isArray(b.secenekler)) return null;
    if (b.secenekler.length === 0 || b.secenekler.length > 40) return null;
    const secenekler: MenuSecenek[] = [];
    for (const s of b.secenekler as Record<string, unknown>[]) {
      const sid = metin(s?.id, 60);
      const urunId = metin(s?.urunId, 100);
      const urunAd = metin(s?.urunAd, 200);
      const adet = tamSayi(s?.adet, 1, 99);
      const ekFiyat = tutar(s?.ekFiyat ?? 0);
      if (!sid || !urunId || !urunAd || !adet || ekFiyat === null) return null;
      secenekler.push({ id: sid, urunId, urunAd, porsiyon: porsiyonNormalize(s.porsiyon), adet, ekFiyat });
    }
    if (new Set(secenekler.map((s) => s.id)).size !== secenekler.length) return null;
    const zorunlu = b.zorunlu !== false;
    const secili = secenekler.find((s) => s.id === b.varsayilanId)?.id ?? null;
    sonuc.push({
      id,
      baslik,
      zorunlu,
      cikarIndirim: zorunlu ? 0 : cikarIndirim,
      varsayilanId: secili ?? (zorunlu ? secenekler[0].id : null),
      secenekler,
    });
  }
  if (new Set(sonuc.map((b) => b.id)).size !== sonuc.length) return null;
  return sonuc;
}

// Yönetim ekranından gelen tanım. İstemci de kaydetmeden önce aynısını çalıştırır.
export function tanimOku(v: unknown): { tanim: SetMenuTanim } | { hata: string } {
  const o = (v ?? {}) as Record<string, unknown>;
  const ad = metin(o.ad, 60);
  if (!ad) return { hata: 'Menüye bir ad ver.' };
  const bolumler = bolumleriOku(o.bolumler);
  if (!bolumler) return { hata: 'Menü içeriği eksik: her parçanın bir başlığı ve en az bir ürünü olmalı.' };
  if (bolumler.length === 0) return { hata: 'Menüye en az bir ürün ekle.' };
  if (bolumler.every((b) => b.varsayilanId === null)) {
    return { hata: 'En az bir parça varsayılan olarak menüde olmalı.' };
  }
  const fiyatTip = o.fiyatTip === 'urunler' ? 'urunler' : 'sabit';
  const fiyat = tutar(o.fiyat ?? 0);
  const indirimYuzde = tutar(o.indirimYuzde ?? 0);
  if (fiyatTip === 'sabit' && !fiyat) return { hata: 'Menü fiyatını gir.' };
  if (indirimYuzde === null || indirimYuzde > 100) return { hata: 'İndirim 0 ile 100 arasında olmalı.' };
  const tarih = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null);
  const baslangic = tarih(o.baslangic);
  const bitis = tarih(o.bitis);
  if (baslangic && bitis && bitis < baslangic) return { hata: 'Bitiş tarihi başlangıçtan önce olamaz.' };
  return {
    tanim: {
      ad,
      ikon: metin(o.ikon, 16) ?? '🍽️',
      aciklama: metin(o.aciklama, 200),
      fiyatTip,
      fiyat: fiyat ?? 0,
      indirimYuzde,
      aktif: o.aktif !== false,
      baslangic,
      bitis,
      bolumler,
    },
  };
}
