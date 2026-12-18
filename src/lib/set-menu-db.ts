// Set menü tanımları — SUNUCU (okuma + cache). Tipler/kurallar: set-menu.ts

import type { SetMenu as SetMenuKayit } from '@prisma/client';
import { unstable_cache } from 'next/cache';
import { db } from '@/lib/db';
import { istanbulTarih } from '@/lib/gun';
import { bolumleriOku, tarihteGecerli, type SetMenu } from '@/lib/set-menu';

export const SET_MENU_CACHE_ETIKET = 'set-menu';

function satirdan(s: SetMenuKayit): Omit<SetMenu, 'satista'> {
  return {
    id: s.id,
    ad: s.ad,
    ikon: s.ikon,
    aciklama: s.aciklama,
    fiyatTip: s.fiyatTip === 'urunler' ? 'urunler' : 'sabit',
    fiyat: Number(s.fiyat),
    indirimYuzde: Number(s.indirimYuzde),
    aktif: s.aktif,
    baslangic: s.baslangic,
    bitis: s.bitis,
    bolumler: bolumleriOku(s.bolumler) ?? [],
  };
}

async function oku(): Promise<Omit<SetMenu, 'satista'>[]> {
  return (await db.setMenu.findMany({ orderBy: [{ sira: 'asc' }, { id: 'asc' }] })).map(satirdan);
}

const okuCache = unstable_cache(oku, ['set-menuler'], {
  tags: [SET_MENU_CACHE_ETIKET],
  revalidate: 3600,
});

// Tarih cache'in DIŞINDA değerlendirilir: gece yarısı menü kendiliğinden açılır/kapanır.
function satistaEkle(liste: Omit<SetMenu, 'satista'>[]): SetMenu[] {
  const bugun = istanbulTarih();
  return liste.map((m) => ({
    ...m,
    satista: m.aktif && m.bolumler.length > 0 && tarihteGecerli(m, bugun),
  }));
}

// Sipariş ekranı + kayıt: TÜM menüler (satışta olmayanlar da — açık hesaptaki eski
// satır düzenlenebilsin). Hata sipariş ekranını düşürmez; yalnız menüler görünmez.
export async function getSetMenuler(): Promise<SetMenu[]> {
  try {
    return satistaEkle(await okuCache());
  } catch (e) {
    console.error('[set-menu] okunamadı:', (e as Error).message);
    return [];
  }
}

// Yönetim ekranı: cache'siz.
export async function getSetMenulerTaze(): Promise<SetMenu[]> {
  return satistaEkle(await oku());
}
