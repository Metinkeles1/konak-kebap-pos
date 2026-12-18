// İstasyon fişleri (Fırın…) — paket sistemi (take-away-system) üzerinden.
//
// POS yazıcıya kendisi basmaz. Dükkândaki kasa PC'de paket sisteminin yazıcı
// programı zaten çalışıyor; fiş oraya gider:
//
//   Garson "Gönder" ─▶ POS (bu modül) ─▶ paket sistemi /api/pos/fis
//                                          └▶ kuyruk + Pusher ─▶ kasa PC programı ─▶ istasyon yazıcısı
//
// Hangi ürün hangi istasyona, hangi istasyon hangi bilgisayar/yazıcıya: paket
// sisteminde Ayarlar → İstasyonlar (TEK AYAR YERİ). POS bu listeyi
// /api/pos/istasyonlar'dan okur. Sözleşmenin öbür ucu:
// take-away-system/src/lib/printAgent/posTickets.ts
//
// Ortam: POS_YAZICI_TOKEN (iki projede aynı). Paket sistemi adresi menü
// senkronuyla aynı yerden (NEXT_PUBLIC_MENU_URL'nin kökü) alınır.

import { unstable_cache } from 'next/cache';
import { db } from '@/lib/db';
import type { FisIstasyonu } from '@/lib/mutfak';
import { porsiyonEtiket } from '@/lib/porsiyon';

const PAKET_URL = new URL(
  process.env.NEXT_PUBLIC_MENU_URL ?? 'https://take-away-system.vercel.app/api/products'
).origin;
const TOKEN = process.env.POS_YAZICI_TOKEN ?? '';

// Ulaşılamayan / reddedilen istek. kalici=true: tekrar denemek işe yaramaz
// (gövde geçersiz) → giden kutusundan atılır.
export class PaketHatasi extends Error {
  constructor(
    mesaj: string,
    readonly kalici = false
  ) {
    super(mesaj);
  }
}

async function istek(yol: string, sureMs: number, init?: RequestInit): Promise<unknown> {
  if (!TOKEN) throw new PaketHatasi('POS_YAZICI_TOKEN tanımlı değil');
  let r: Response;
  try {
    r = await fetch(`${PAKET_URL}${yol}`, {
      ...init,
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(sureMs),
    });
  } catch (e) {
    throw new PaketHatasi(`paket sistemine ulaşılamadı: ${(e as Error).message}`);
  }
  if (!r.ok) {
    const govde = await r.text().catch(() => '');
    // 400 = bizim gövdemiz bozuk → kalıcı. 401 (şifre) / 5xx → düzelince geçer.
    throw new PaketHatasi(`paket sistemi HTTP ${r.status} ${govde.slice(0, 200)}`, r.status === 400);
  }
  return r.json();
}

// ─── Fiş basan istasyonlar ────────────────────────────────────────────────

async function istasyonlariCek(): Promise<FisIstasyonu[]> {
  if (!TOKEN) return []; // kurulmamış → hiçbir ürün fiş basmaz, Gönder butonu çıkmaz
  // Kısa süre: masa ekranı açılırken (cache boşsa) bunu bekler. Cache dolduktan
  // sonra eski liste anında döner, tazeleme arkada yapılır.
  const j = (await istek('/api/pos/istasyonlar', 3000)) as { istasyonlar?: FisIstasyonu[] };
  return Array.isArray(j.istasyonlar) ? j.istasyonlar : [];
}

const istasyonlarCache = unstable_cache(istasyonlariCek, ['pos-fis-istasyonlari'], {
  revalidate: 30, // Ayarlar'da yapılan değişiklik en geç 30 sn'de POS'a yansır
});

// Ekran / düzenleme için (cache'li). null = paket sistemine şu an ulaşılamıyor.
export async function fisIstasyonlari(): Promise<FisIstasyonu[] | null> {
  try {
    return await istasyonlarCache();
  } catch (e) {
    console.warn('[paket-fis] istasyon listesi alınamadı:', (e as Error).message);
    return null;
  }
}

// Gönder anında taze liste (cache'siz) — ulaşılamazsa PaketHatasi fırlatır.
export const fisIstasyonlariTaze = istasyonlariCek;

// ─── Fiş isteği (take-away-system posTickets.ts ile aynı sözleşme) ──────────

export type FisTur = 'siparis' | 'ek' | 'iptal' | 'degisiklik';
export type FisKalemi = {
  adet: number;
  ad: string;
  porsiyon?: string; // "1,5 Porsiyon" · "Yarım" — fişte adın altına ayrı satır
  notlar: string[];
  kaynak?: string;
};
export type IstasyonFisi = {
  istasyonId: string;
  tur: FisTur;
  kalemler: FisKalemi[]; // değişiklikte ESKİ hali
  yeni?: FisKalemi[]; // yalnız değişiklikte
};
// Masanın fiş basmayan istasyonlarda (Izgara…) hazırlanan ürünleri — sipariş
// fişlerinin altına "IZGARAYI BEKLE" kutusuyla basılır (usta hazırlamaz, bekler).
export type BirlikteGrup = { ad: string; kalemler: FisKalemi[] };
export type FisGovdesi = {
  kaynak: string;
  masa: string;
  zaman: string;
  fisler: IstasyonFisi[];
  birlikte?: BirlikteGrup[];
};
export type FisSonucu = {
  basilan: { istasyonId: string; ad: string; adet: number }[];
  atlanan: string[];
};

// DB satırından fiş kalemi: porsiyon AYRI alan (ad uzayıp kenardan taşmasın,
// fişte ürünün altına büyük harfle basılır), not çiplere bölünmüş.
export function fisKalemi(k: {
  adet: number;
  urunAd: string;
  porsiyon: number;
  not: string | null;
  kaynakMasa?: string | null;
  menuAd?: string | null; // set menünün parçasıysa menünün adı (fişte not satırı)
}): FisKalemi {
  const p = porsiyonEtiket(k.porsiyon);
  return {
    adet: k.adet,
    ad: k.urunAd,
    ...(p ? { porsiyon: p } : {}),
    notlar: [
      ...(k.not ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      ...(k.menuAd ? [k.menuAd] : []),
    ],
    ...(k.kaynakMasa ? { kaynak: k.kaynakMasa } : {}),
  };
}

export function fisBasligi(a: {
  tip: string;
  masa: { ad: string } | null;
  etiket: string | null;
}): Pick<FisGovdesi, 'kaynak' | 'masa'> {
  return a.tip === 'gelal'
    ? { kaynak: 'GEL-AL', masa: `Gel-Al ${a.etiket ?? ''}`.trim() }
    : { kaynak: 'SALON', masa: `Masa ${a.masa?.ad ?? a.etiket ?? '?'}` };
}

// ─── Giden kutusu (FisGiden) ──────────────────────────────────────────────

// Bundan eski iletilemeyen fiş atılır: saatler sonra çıkan iptal fişi
// mutfakta yalnız kafa karıştırır.
const ESKI_MS = 3 * 60 * 60_000;

// Bekleyen fişleri SIRAYLA iletir (iptal, kendisinden sonraki siparişten önce
// çıksın). Paket sistemine ulaşılamazsa durur: kalanlar sonraki çağrıda denenir.
// Aynı satırı iki istek aynı anda iletse de anahtar ("fg-<id>") aynı olduğundan
// paket sistemi bir kez basar. Dönüş: bu çağrıda iletilen satır → sonucu.
export async function bekleyenFisleriIlet(): Promise<Map<number, FisSonucu>> {
  const iletilen = new Map<number, FisSonucu>();
  const satirlar = await db.fisGiden.findMany({ orderBy: { id: 'asc' }, take: 50 });
  for (const s of satirlar) {
    if (Date.now() - s.olusturma.getTime() > ESKI_MS) {
      console.error(`[paket-fis] iletilemeden eskidi, atıldı: #${s.id} ${s.ozet} (${s.hata ?? ''})`);
      await db.fisGiden.deleteMany({ where: { id: s.id } });
      continue;
    }
    try {
      const sonuc = (await istek('/api/pos/fis', 8000, {
        method: 'POST',
        body: JSON.stringify({ ...(s.govde as FisGovdesi), anahtar: `fg-${s.id}` }),
      })) as FisSonucu;
      if (sonuc.atlanan?.length) {
        console.warn(`[paket-fis] #${s.id} ${s.ozet}: istasyon basmıyor →`, sonuc.atlanan.join(', '));
      }
      await db.fisGiden.deleteMany({ where: { id: s.id } });
      iletilen.set(s.id, sonuc);
    } catch (e) {
      const h = e as PaketHatasi;
      console.error(`[paket-fis] #${s.id} ${s.ozet}: ${h.message}`);
      if (h.kalici) {
        await db.fisGiden.deleteMany({ where: { id: s.id } });
        continue;
      }
      await db.fisGiden.updateMany({
        where: { id: s.id },
        data: { deneme: { increment: 1 }, hata: h.message.slice(0, 500) },
      });
      break; // sistem kapalı/şifre yanlış → sonrakiler de geçmez, sıra bozulmasın
    }
  }
  return iletilen;
}
