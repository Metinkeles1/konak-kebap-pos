'use client';

// TASLAK SİPARİŞ YÖNETİCİSİ — İSTEMCİ (POS sektöründeki "gönderilmemiş sipariş").
//
// Garsonun dokunduğu ürünler sunucuya GİTMEZ; bu cihazda taslak olarak birikir
// (anında, ağsız) ve localStorage'da saklanır (sekme/telefon kapansa da kaybolmaz).
// "Kaydet" — ya da ekrandan HER ÇIKIŞ (← Salon, geri hareketi, başka sayfa) —
// taslağı TEK istekte /api/adisyon/gonder'e yollar: kaydet + tek yayın.
// İstasyon fişi (Fırın) YALNIZ garson fiş butonuna basınca çıkar (fis: true);
// kaydetme, çıkış ve ödeme öncesi kayıt asla fiş basmaz.
//
// Neden modül düzeyinde (React bileşeni değil): garson masadan çıkınca bileşen
// kapanır ama gönderim ARKA PLANDA sürmeli, sonucu salonda görünmeli. Yönetici
// sayfa geçişlerinden etkilenmez; salon kartları aynı depoyu okur (✏️/⚠ rozeti).
//
// Güvenlik ağları:
//  · İdempotency: her gönderim partisinin bir anahtarı var; ağ koparsa AYNI
//    anahtarla tekrar denenir → sunucu ikinci kez yazmaz (çift ürün/fiş yok).
//    Uçuştaki parti kilitlidir (düzenlenemez) ki tekrar deneme aynı içeriği yollasın.
//  · Tek FIFO kuyruk: kaydedilmiş kalem düzenlemeleri ve gönderimler kullanıcı
//    sırasıyla gider (ör. "4'e düşür" ile "1 tane daha ekle" yarışmaz).
//  · Otomatik tekrar: bağlantı gelince, sayfa geri gelince ve 30 sn'de bir.
//  · Sayfa kapanırken (pagehide) keepalive ile gönderilir.

import { useSyncExternalStore } from 'react';
import type { KalemDetay } from './adisyon';
import type { Yazdirma } from './gonder';
import { porsiyonFiyat } from './porsiyon';
import { icerikAnahtari, type MenuKalemi } from './set-menu';
import { pusherClient, TASLAK_KANAL, OLAY_TASLAK } from './pusher-client';

// ─── Tipler ──────────────────────────────────────────────────────────────

export type TaslakKalem = {
  tid: number; // negatif; cihazda benzersiz (sunucu id'leriyle çakışmaz)
  urunId: string;
  urunAd: string;
  tamFiyat: number; // tam porsiyon fiyatı (porsiyon sunucuda çarpılır)
  adet: number;
  porsiyon: number;
  ikram: boolean;
  not: string | null;
  zaman: number; // eklenme (ms) — unutulma alarmı
  menuIcerik?: MenuKalemi[] | null; // set menü satırı (eski depo kaydında yok)
};

// Masa siparişi masaId ile (adisyon yoksa sunucu açar), gel-al adisyonId ile.
export type Hedef = { masaId: number | null; adisyonId: number | null };

type GonderKalem = {
  urunId: string;
  urunAd: string;
  birimFiyat: number;
  adet: number;
  porsiyon: number;
  ikram: boolean;
  not: string | null;
  menuIcerik: MenuKalemi[] | null;
};

// Uçuştaki (veya yarıda kalmış) parti: aynı anahtar + aynı içerikle tekrar denenir.
// fis: garson fişi açıkça istedi mi (eski depo kaydında yok → istenmedi sayılır).
type Giden = { anahtar: string; tids: number[]; kalemler: GonderKalem[]; fis?: boolean };

export type MasaTaslak = {
  kalemler: TaslakKalem[];
  giden: Giden | null;
  hedef: Hedef;
  durum: 'hazir' | 'gonderiliyor' | 'hata';
  hata: string | null;
};

export type GonderSonuc = { ok: true; yazdirma: Yazdirma | null } | { ok: false; hata: string };

// Başarılı gönderimden sonra açık masa ekranına giden olay: sunucunun güncel
// kalemleri. yenile=true → gönderim uçarken kaydedilmiş satırlarda başka
// değişiklik sıraya girdi; ekran kuyruk bitince sunucudan tazelensin.
export type GonderimOlayi = { adisyonId: number | null; kalemler: KalemDetay[]; yenile: boolean };

type GonderCevap = { ok: true; adisyonId: number | null; kalemler: KalemDetay[]; yazdirma: Yazdirma };

// Bu süreden eski taslak salonda "unutuldu" diye yanıp söner.
export const UNUTMA_MS = 3 * 60_000;
// Başka cihazın "giriliyor" sinyali bu süre yenilenmezse düşer (cihaz kapandıysa).
const UZAK_OMUR_MS = 15 * 60_000;
const SINYAL_YENILE_MS = 5 * 60_000;
const DEPO = 'pos-taslak-v1';

export const anahtarMasa = (masaId: number) => `m:${masaId}`;
export const anahtarGelal = (adisyonId: number) => `a:${adisyonId}`;

const BOS: MasaTaslak = Object.freeze({
  kalemler: [],
  giden: null,
  hedef: { masaId: null, adisyonId: null },
  durum: 'hazir',
  hata: null,
}) as MasaTaslak;

const tarayici = typeof window !== 'undefined';

// ─── Depo (bellek + localStorage) ────────────────────────────────────────

let durumlar: Map<string, MasaTaslak> | null = null;
const dinleyiciler = new Set<() => void>();
let sonTid = 0;

function depodanOku(): Map<string, MasaTaslak> {
  const m = new Map<string, MasaTaslak>();
  if (!tarayici) return m;
  try {
    const raw = localStorage.getItem(DEPO);
    const obj = raw ? (JSON.parse(raw) as Record<string, Partial<MasaTaslak>>) : {};
    for (const [k, v] of Object.entries(obj)) {
      const kalemler = Array.isArray(v.kalemler) ? v.kalemler : [];
      const giden = v.giden ?? null;
      if (kalemler.length === 0 && !giden) continue;
      m.set(k, {
        kalemler,
        giden,
        hedef: v.hedef ?? { masaId: null, adisyonId: null },
        // Yarıda kalmış parti: otomatik tekrar denenecek (bkz. bekleyenleriDene).
        durum: giden ? 'hata' : 'hazir',
        hata: giden ? 'Kayıt yarıda kaldı — tekrar deneniyor…' : null,
      });
      for (const x of kalemler) sonTid = Math.min(sonTid, x.tid);
    }
  } catch {
    /* bozuk kayıt → boş başla */
  }
  return m;
}

function yukle(): Map<string, MasaTaslak> {
  if (!durumlar) durumlar = depodanOku();
  return durumlar;
}

function kaydet() {
  if (!tarayici) return;
  try {
    const obj: Record<string, Pick<MasaTaslak, 'kalemler' | 'giden' | 'hedef'>> = {};
    for (const [k, v] of yukle()) {
      if (v.kalemler.length || v.giden) obj[k] = { kalemler: v.kalemler, giden: v.giden, hedef: v.hedef };
    }
    localStorage.setItem(DEPO, JSON.stringify(obj));
  } catch {
    /* kota/özel mod — bellekte devam */
  }
}

function bildir() {
  for (const f of dinleyiciler) f();
}

function yaz(key: string, yeni: MasaTaslak) {
  const eski = oku(key);
  yukle().set(key, yeni);
  kaydet();
  sinyalKontrol(key, eski.kalemler.length > 0, yeni.kalemler.length > 0);
  bildir();
}

export function oku(key: string): MasaTaslak {
  return yukle().get(key) ?? BOS;
}

export function abone(fn: () => void): () => void {
  dinleyiciler.add(fn);
  return () => {
    dinleyiciler.delete(fn);
  };
}

function yeniTid(): number {
  sonTid = Math.min(sonTid, 0) - 1;
  return sonTid;
}

function uuid(): string {
  if (tarayici && typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

const kilitliTidler = (s: MasaTaslak) => new Set(s.giden?.tids ?? []);

export function kilitliMi(key: string, tid: number): boolean {
  return kilitliTidler(oku(key)).has(tid);
}

// ─── Taslak işlemleri (anında, ağsız) ───────────────────────────────────

// Ekran açılınca masanın/gel-al'ın hedefini bildirir (gönderim nereye gidecek).
export function hedefAyarla(key: string, hedef: Hedef) {
  const s = oku(key);
  if (s.hedef.masaId === hedef.masaId && s.hedef.adisyonId === hedef.adisyonId) return;
  yaz(key, { ...s, hedef });
}

// Ürüne dokun: kilitli olmayan sade satır (tam, notsuz, ikramsız; set menüde aynı
// içerik) varsa adet artar. ayri=true → hep yeni satır ("seçerek ekle": o satır
// özelleştirilecek). Dönüş: etkilenen satır.
export function taslakEkle(
  key: string,
  u: { id: string; name: string; price: number; menuIcerik?: MenuKalemi[] | null },
  ayri = false
): TaslakKalem {
  const s = oku(key);
  const kilit = kilitliTidler(s);
  const i = ayri
    ? -1
    : s.kalemler.findIndex(
        (k) =>
          !kilit.has(k.tid) &&
          k.urunId === u.id &&
          k.porsiyon === 1 &&
          !k.ikram &&
          !k.not &&
          icerikAnahtari(k.menuIcerik) === icerikAnahtari(u.menuIcerik)
      );
  const kalemler =
    i >= 0
      ? s.kalemler.map((k, j) => (j === i ? { ...k, adet: k.adet + 1 } : k))
      : [
          ...s.kalemler,
          {
            tid: yeniTid(),
            urunId: u.id,
            urunAd: u.name,
            tamFiyat: u.price,
            adet: 1,
            porsiyon: 1,
            ikram: false,
            not: null,
            zaman: Date.now(),
            menuIcerik: u.menuIcerik ?? null,
          },
        ];
  yaz(key, { ...s, kalemler, durum: s.durum === 'hata' && !s.giden ? 'hazir' : s.durum });
  sinyalTazele(key);
  return kalemler[i >= 0 ? i : kalemler.length - 1];
}

// false = satır uçuşta (kilitli) ya da yok.
export function taslakGuncelle(
  key: string,
  tid: number,
  veri: Partial<Pick<TaslakKalem, 'adet' | 'porsiyon' | 'ikram' | 'not' | 'tamFiyat' | 'menuIcerik'>>
): boolean {
  const s = oku(key);
  if (kilitliTidler(s).has(tid) || !s.kalemler.some((k) => k.tid === tid)) return false;
  yaz(key, { ...s, kalemler: s.kalemler.map((k) => (k.tid === tid ? { ...k, ...veri } : k)) });
  return true;
}

export function taslakSil(key: string, tid: number): boolean {
  const s = oku(key);
  if (kilitliTidler(s).has(tid)) return false;
  yaz(key, { ...s, kalemler: s.kalemler.filter((k) => k.tid !== tid) });
  return true;
}

// Taslak satır → ekrandaki kalem (hesap/toplam/fiş önizleme aynı tipi kullanır).
export function taslakDetayi(k: TaslakKalem): KalemDetay {
  return {
    id: k.tid,
    urunId: k.urunId,
    urunAd: k.urunAd,
    birimFiyat: porsiyonFiyat(k.tamFiyat, k.porsiyon),
    adet: k.adet,
    porsiyon: k.porsiyon,
    ikram: k.ikram,
    durum: 'acik',
    kaynakMasa: null,
    not: k.not,
    gonderilenAdet: 0,
    menuIcerik: k.menuIcerik ?? null,
  };
}

// ─── Global FIFO kuyruk ──────────────────────────────────────────────────

let kuyruk: Promise<unknown> = Promise.resolve();

export function kuyrukla<T>(fn: () => Promise<T>): Promise<T> {
  const p = kuyruk.then(() => fn());
  kuyruk = p.catch(() => {});
  return p;
}

// Sıradaki her iş bitene dek bekler (bekleme sırasında eklenenler dahil).
export async function kuyrukBitir(): Promise<void> {
  let p: Promise<unknown>;
  do {
    p = kuyruk;
    await p.catch(() => {});
  } while (p !== kuyruk);
}

// Kaydedilmiş (sunucudaki) bir kalemi değiştiren istek — gönderimlerle aynı
// sırada gider. Başarısızsa masa "hata" işaretlenir (salonda ⚠ görünür).
const mutasyonSayac = new Map<string, number>();
export function kalemMutasyonu(key: string, fn: () => Promise<void>): Promise<void> {
  mutasyonSayac.set(key, (mutasyonSayac.get(key) ?? 0) + 1);
  return kuyrukla(fn).catch((e: unknown) => {
    const s = oku(key);
    yaz(key, { ...s, durum: 'hata', hata: 'Son değişiklik kaydedilemedi — masayı açıp kontrol et.' });
    throw e;
  });
}

// ─── Gönderim ────────────────────────────────────────────────────────────

const gonderimDinleyicileri = new Map<string, Set<(o: GonderimOlayi) => void>>();

export function gonderimDinle(key: string, fn: (o: GonderimOlayi) => void): () => void {
  const set = gonderimDinleyicileri.get(key) ?? new Set();
  set.add(fn);
  gonderimDinleyicileri.set(key, set);
  return () => {
    set.delete(fn);
  };
}

const uyu = (ms: number) => new Promise((r) => setTimeout(r, ms));

type IstekSonucu = { ok: true; veri: GonderCevap } | { ok: false; hata: string; kalici: boolean };

// Aynı gövde (aynı anahtar) ile birkaç kez dener: kopukluk/5xx geçicidir,
// 4xx kalıcıdır (sunucu transaction'ı geri aldı — tekrar denemek boşuna).
async function istekAt(govde: object): Promise<IstekSonucu> {
  let sonHata = 'Bağlantı yok — sipariş bu cihazda saklı, otomatik tekrar denenecek.';
  for (const ms of [0, 800, 2000, 4000]) {
    if (ms) await uyu(ms);
    try {
      const r = await fetch('/api/adisyon/gonder', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(govde),
        signal: AbortSignal.timeout(25_000),
      });
      const j = (await r.json().catch(() => null)) as (GonderCevap & { error?: string }) | null;
      if (r.ok && j?.ok) return { ok: true, veri: j };
      if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) {
        return { ok: false, hata: j?.error ?? `Kaydedilemedi (HTTP ${r.status})`, kalici: true };
      }
      sonHata = j?.error ?? `Sunucu hatası (HTTP ${r.status}) — tekrar denenecek.`;
    } catch {
      /* ağ hatası / zaman aşımı → tekrar dene */
    }
  }
  return { ok: false, hata: sonHata, kalici: false };
}

function hedefGovdesi(h: Hedef): { masaId: number } | { adisyonId: number } | null {
  if (h.masaId != null) return { masaId: h.masaId };
  if (h.adisyonId != null) return { adisyonId: h.adisyonId };
  return null;
}

// Mevcut "giden" partiyi yollar (kuyruk içinden çağrılır).
async function partiGonder(key: string): Promise<GonderSonuc> {
  let s = oku(key);
  const g = s.giden;
  if (!g) return { ok: true, yazdirma: null };
  const hedef = hedefGovdesi(s.hedef);
  if (!hedef) {
    yaz(key, { ...s, giden: null, durum: 'hata', hata: 'Sipariş hedefi bilinmiyor — masayı yeniden aç.' });
    return { ok: false, hata: 'Sipariş hedefi bilinmiyor' };
  }
  const sayac0 = mutasyonSayac.get(key) ?? 0;
  yaz(key, { ...s, durum: 'gonderiliyor', hata: null });

  const r = await istekAt({
    anahtar: g.anahtar,
    ...hedef,
    kalemler: g.kalemler,
    fis: g.fis === true,
  });
  s = oku(key);
  if (!r.ok) {
    // Kalıcı hata: parti çözülür, ürünler taslakta kalır (düzeltilip yeniden gönderilir).
    yaz(key, { ...s, giden: r.kalici ? null : s.giden, durum: 'hata', hata: r.hata });
    return { ok: false, hata: r.hata };
  }

  const gitti = new Set(g.tids);
  const y = r.veri.yazdirma;
  const yazdirmaHata = y.durum === 'hata' ? y.hata : null;
  yaz(key, {
    kalemler: s.kalemler.filter((k) => !gitti.has(k.tid)),
    giden: null,
    hedef: { ...s.hedef, adisyonId: r.veri.adisyonId ?? s.hedef.adisyonId },
    durum: yazdirmaHata ? 'hata' : 'hazir',
    hata: yazdirmaHata,
  });
  const olay: GonderimOlayi = {
    adisyonId: r.veri.adisyonId,
    kalemler: r.veri.kalemler,
    yenile: (mutasyonSayac.get(key) ?? 0) !== sayac0,
  };
  for (const f of gonderimDinleyicileri.get(key) ?? []) f(olay);
  return { ok: true, yazdirma: y };
}

// fis: fiş de basılsın. bosOlabilir: taslak boşken de parti aç (yalnız fiş isteği).
function partiOlustur(key: string, fis: boolean, bosOlabilir: boolean): boolean {
  const s = oku(key);
  if (s.giden) return true;
  if (s.kalemler.length === 0 && !bosOlabilir) return false;
  yaz(key, {
    ...s,
    giden: {
      anahtar: uuid(),
      fis,
      tids: s.kalemler.map((k) => k.tid),
      kalemler: s.kalemler.map((k) => ({
        urunId: k.urunId,
        urunAd: k.urunAd,
        birimFiyat: k.tamFiyat,
        adet: k.adet,
        porsiyon: k.porsiyon,
        ikram: k.ikram,
        not: k.not,
        menuIcerik: k.menuIcerik ?? null,
      })),
    },
  });
  return true;
}

// Taslağı kaydet. Önce yarıda kalmış parti (aynı anahtarla), sonra şimdiki
// taslak. fis: basılmamış ürünleri yazıcıya da yolla (taslak boş olsa bile) —
// yalnız garson fiş butonuna bastığında verilir.
// sadeceGiden: yalnız yarıda kalmışı tamamla (otomatik tekrar).
export function gonder(
  key: string,
  opt: { fis?: boolean; sadeceGiden?: boolean } = {}
): Promise<GonderSonuc> {
  return kuyrukla(async (): Promise<GonderSonuc> => {
    let son: GonderSonuc | null = null;
    const fis = opt.fis === true;
    let fisGerek = fis; // yarıdaki parti fişi zaten bastıysa ikinci istek gerekmez
    const yarida = oku(key).giden;
    if (yarida) {
      if (yarida.fis) fisGerek = false;
      son = await partiGonder(key);
      if (!son.ok) return son;
    }
    if (opt.sadeceGiden) return son ?? { ok: true, yazdirma: null };
    if (!partiOlustur(key, fis, fisGerek)) return son ?? { ok: true, yazdirma: null };
    return partiGonder(key);
  });
}

// Yarıda kalmış tüm partileri tekrar dener (aynı anahtarla → çift kayıt olmaz).
export function bekleyenleriDene() {
  for (const [key, s] of yukle()) {
    if (s.giden && s.durum !== 'gonderiliyor') void gonder(key, { sadeceGiden: true });
  }
}

// ─── Ekran yaşam döngüsü ─────────────────────────────────────────────────

const acikEkran = new Map<string, number>();

// Masa ekranı açıldı: sunucudan taze veri geldiği için eski "kaydedilemedi"
// uyarısı düşer; yarıda kalmış parti varsa hemen tekrar denenir.
export function ekranAcildi(key: string) {
  acikEkran.set(key, (acikEkran.get(key) ?? 0) + 1);
  const s = oku(key);
  if (s.giden) {
    void gonder(key, { sadeceGiden: true });
  } else if (s.durum === 'hata') {
    yaz(key, { ...s, durum: 'hazir', hata: null });
  }
}

// Masa ekranından çıkıldı (← Salon, geri hareketi, başka sayfa): bekleyen her
// ürün ARKA PLANDA kaydedilir — garson beklemez, unutulan sipariş olmaz. Fiş basılmaz.
// setTimeout: React StrictMode'un sahte kapat-aç'ı ve aynı masanın hemen
// yeniden açılması gönderim tetiklemesin.
export function ekranKapandi(key: string) {
  acikEkran.set(key, Math.max(0, (acikEkran.get(key) ?? 1) - 1));
  setTimeout(() => {
    if ((acikEkran.get(key) ?? 0) > 0) return;
    const s = oku(key);
    if (s.kalemler.length || s.giden) void gonder(key);
  }, 0);
}

// Sayfa kapanıyor (sekme kapatma, tarayıcıdan çıkış): keepalive ile yolla.
// Cevap işlenemez; parti depoda kalır ve sonraki açılışta AYNI anahtarla
// yeniden denenir → sunucu zaten yazdıysa tekrar yazmaz.
export function sayfaKapaniyor(key: string) {
  if (!partiOlustur(key, false, false)) return;
  const s = oku(key);
  const hedef = hedefGovdesi(s.hedef);
  if (!s.giden || !hedef) return;
  try {
    void fetch('/api/adisyon/gonder', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        anahtar: s.giden.anahtar,
        ...hedef,
        kalemler: s.giden.kalemler,
        fis: s.giden.fis === true,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* keepalive desteklenmiyor → sonraki açılışta denenir */
  }
}

// ─── Diğer cihazlara "giriliyor" sinyali ────────────────────────────────

const CIHAZ = uuid();
const sonSinyal = new Map<string, number>();

function sinyalGonder(key: string, varMi: boolean) {
  if (!tarayici) return;
  sonSinyal.set(key, varMi ? Date.now() : 0);
  void fetch('/api/masa/taslak', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ anahtar: key, var: varMi, cihaz: CIHAZ }),
    keepalive: true,
  }).catch(() => {});
}

function sinyalKontrol(key: string, onceVar: boolean, simdiVar: boolean) {
  if (onceVar !== simdiVar) sinyalGonder(key, simdiVar);
}

// Uzun süren taslakta sinyal alıcılarda süre aşımına uğramasın.
function sinyalTazele(key: string) {
  const t = sonSinyal.get(key) ?? 0;
  if (t > 0 && Date.now() - t > SINYAL_YENILE_MS) sinyalGonder(key, true);
}

// Başka cihazların taslakları: anahtar → (cihaz → son sinyal zamanı).
const uzak = new Map<string, Map<string, number>>();

function uzakIsle(p: { anahtar?: unknown; var?: unknown; cihaz?: unknown }) {
  if (typeof p?.anahtar !== 'string' || typeof p.cihaz !== 'string' || p.cihaz === CIHAZ) return;
  const m = uzak.get(p.anahtar) ?? new Map<string, number>();
  if (p.var === true) m.set(p.cihaz, Date.now());
  else m.delete(p.cihaz);
  if (m.size) uzak.set(p.anahtar, m);
  else uzak.delete(p.anahtar);
  bildir();
}

// Başka bir cihazda bu masaya taslak girildiği son an (yoksa null). Ham değer
// döner (anlık görüntü kararlı kalsın); süre aşımını çağıran `uzakAktif` ile bakar.
export function uzakZaman(key: string): number | null {
  const m = uzak.get(key);
  if (!m) return null;
  let son = 0;
  for (const t of m.values()) son = Math.max(son, t);
  return son;
}

export function uzakAktif(zaman: number | null, now: number): boolean {
  return zaman != null && now - zaman < UZAK_OMUR_MS;
}

// ─── React kancaları ─────────────────────────────────────────────────────

const sunucuBos = () => BOS;
const sunucuNull = () => null;

export function useTaslak(key: string | null): MasaTaslak {
  return useSyncExternalStore(
    abone,
    () => (key ? oku(key) : BOS),
    sunucuBos
  );
}

export function useUzakTaslak(key: string | null): number | null {
  return useSyncExternalStore(
    abone,
    () => (key ? uzakZaman(key) : null),
    sunucuNull
  );
}

// ─── Başlatma (yalnız tarayıcı) ─────────────────────────────────────────

if (tarayici) {
  // Başka sekme aynı depoyu değiştirdiyse belleği tazele (uçuştaki durum korunur).
  window.addEventListener('storage', (e) => {
    if (e.key !== DEPO) return;
    const taze = depodanOku();
    for (const [k, v] of yukle()) {
      const t = taze.get(k);
      if (t && v.durum === 'gonderiliyor') t.durum = 'gonderiliyor';
      if (!t && v.durum === 'gonderiliyor') taze.set(k, v);
    }
    durumlar = taze;
    bildir();
  });
  window.addEventListener('online', bekleyenleriDene);
  window.addEventListener('pageshow', (e) => {
    if ((e as PageTransitionEvent).persisted) bekleyenleriDene();
  });
  setInterval(() => {
    if (navigator.onLine) bekleyenleriDene();
  }, 30_000);
  setTimeout(() => {
    bekleyenleriDene();
    // Önceki oturumdan kalan taslaklar diğer cihazlarda da görünsün.
    for (const [k, v] of yukle()) if (v.kalemler.length) sinyalGonder(k, true);
  }, 1500);

  const pc = pusherClient;
  if (pc) pc.subscribe(TASLAK_KANAL).bind(OLAY_TASLAK, uzakIsle);
}
