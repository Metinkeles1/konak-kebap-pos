'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { para } from '@/lib/format';
import type { Urun, UrunGrubu } from '@/lib/menu';
import {
  icerikOzeti,
  menuBirimFiyat,
  varsayilanIcerik,
  type SetMenu,
  type SetMenuTanim,
} from '@/lib/set-menu';
import { MenuFormu } from './MenuFormu';

type Duzenlenen = { id: number | null; tanim: SetMenuTanim };

const BOS: SetMenuTanim = {
  ad: '',
  ikon: '🍽️',
  aciklama: null,
  fiyatTip: 'sabit',
  fiyat: 0,
  indirimYuzde: 10,
  aktif: true,
  baslangic: null,
  bitis: null,
  bolumler: [],
};

function tanimi(m: SetMenu): SetMenuTanim {
  return {
    ad: m.ad,
    ikon: m.ikon,
    aciklama: m.aciklama,
    fiyatTip: m.fiyatTip,
    fiyat: m.fiyat,
    indirimYuzde: m.indirimYuzde,
    aktif: m.aktif,
    baslangic: m.baslangic,
    bitis: m.bitis,
    bolumler: m.bolumler,
  };
}

const gunAy = (t: string) =>
  new Date(`${t}T12:00:00+03:00`).toLocaleDateString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: 'numeric',
    month: 'long',
  });

function tarihMetni(m: SetMenu): string | null {
  if (m.baslangic && m.bitis) return `${gunAy(m.baslangic)} – ${gunAy(m.bitis)}`;
  if (m.baslangic) return `İlk gün ${gunAy(m.baslangic)}`;
  if (m.bitis) return `Son gün ${gunAy(m.bitis)}`;
  return null;
}

const DUGME = 'rounded-lg border border-slate-700 px-3 py-2 text-slate-300 hover:bg-slate-800';

export function MenulerClient({
  gruplar,
  ilkMenuler,
}: {
  gruplar: UrunGrubu[];
  ilkMenuler: SetMenu[];
}) {
  const [menuler, setMenuler] = useState(ilkMenuler);
  const [duzenlenen, setDuzenlenen] = useState<Duzenlenen | null>(null);
  const [silinecek, setSilinecek] = useState<number | null>(null);
  const [hata, setHata] = useState<string | null>(null);

  const urunMap = useMemo(() => {
    const m = new Map<string, Urun>();
    for (const g of gruplar) for (const u of g.urunler) m.set(u.id, u);
    return m;
  }, [gruplar]);

  // optimistik: liste anında değişir, hata olursa geri alınır. Dönüş: hata metni.
  async function istek(
    method: 'POST' | 'PATCH' | 'DELETE',
    govde: object,
    optimistik?: (l: SetMenu[]) => SetMenu[]
  ): Promise<string | null> {
    const onceki = menuler;
    setHata(null);
    if (optimistik) setMenuler(optimistik);
    try {
      const r = await fetch('/api/set-menu', {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(govde),
      });
      const j = (await r.json().catch(() => null)) as { menuler?: SetMenu[]; error?: string } | null;
      if (r.ok && j?.menuler) {
        setMenuler(j.menuler);
        return null;
      }
      if (optimistik) setMenuler(onceki);
      return j?.error ?? `Kaydedilemedi (HTTP ${r.status})`;
    } catch {
      if (optimistik) setMenuler(onceki);
      return 'Bağlantı yok. Değişiklik kaydedilmedi, tekrar dene.';
    }
  }

  function tasi(i: number, yon: -1 | 1) {
    const yeni = [...menuler];
    [yeni[i], yeni[i + yon]] = [yeni[i + yon], yeni[i]];
    void istek('PATCH', { sira: yeni.map((m) => m.id) }, () => yeni).then(setHata);
  }

  function aktifCevir(m: SetMenu) {
    void istek('PATCH', { id: m.id, aktif: !m.aktif }, (l) =>
      l.map((x) => (x.id === m.id ? { ...x, aktif: !m.aktif } : x))
    ).then(setHata);
  }

  function sil(m: SetMenu) {
    setSilinecek(null);
    void istek('DELETE', { id: m.id }, (l) => l.filter((x) => x.id !== m.id)).then(setHata);
  }

  if (duzenlenen) {
    return (
      <MenuFormu
        yeni={duzenlenen.id === null}
        ilk={duzenlenen.tanim}
        gruplar={gruplar}
        urunMap={urunMap}
        onVazgec={() => setDuzenlenen(null)}
        onKaydet={async (tanim) => {
          const h = await istek('POST', {
            ...tanim,
            ...(duzenlenen.id !== null ? { id: duzenlenen.id } : {}),
          });
          if (!h) setDuzenlenen(null);
          return h;
        }}
      />
    );
  }

  return (
    <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-slate-800 bg-slate-900/80 px-3 py-2.5 backdrop-blur sm:px-4 sm:py-3">
        <Link
          href="/adisyon"
          className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
        >
          ← Salon
        </Link>
        <h1 className="text-base font-bold sm:text-lg">Menüler</h1>
        <button
          onClick={() => setDuzenlenen({ id: null, tanim: BOS })}
          className="ml-auto rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-500"
        >
          Yeni menü
        </button>
      </header>

      <main className="mx-auto max-w-3xl p-3 sm:p-4">
        {hata && (
          <p className="mb-3 rounded-lg bg-rose-500/15 px-3 py-2 text-sm font-medium text-rose-300">{hata}</p>
        )}
        {menuler.length === 0 && (
          <div className="py-16 text-center">
            <p className="text-lg font-bold">Henüz menü yok</p>
            <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-400">
              Çorba, yarım et, yarım Adana gibi ürünleri tek fiyatla bir araya getir. Garson sipariş
              ekranında tek dokunuşla ekler.
            </p>
            <button
              onClick={() => setDuzenlenen({ id: null, tanim: { ...BOS, ad: 'Ramazan Menüsü', ikon: '🌙' } })}
              className="mt-5 rounded-lg border border-slate-600 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-slate-800"
            >
              🌙 Ramazan Menüsü oluştur
            </button>
          </div>
        )}
        <ul className="space-y-3">
          {menuler.map((m, i) => {
            const { icerik, eksik } = varsayilanIcerik(m, (id) => urunMap.has(id));
            const fiyat = menuBirimFiyat(m, icerik, (id) => urunMap.get(id)?.price);
            const tarih = tarihMetni(m);
            const durum = !m.aktif
              ? { metin: 'Kapalı', renk: 'text-slate-400' }
              : eksik
                ? { metin: `${eksik} tükendi, eklenemez`, renk: 'text-rose-300' }
                : !m.satista
                  ? { metin: 'Bugün satışta değil', renk: 'text-amber-300' }
                  : { metin: 'Satışta', renk: 'text-emerald-300' };
            return (
              <li key={m.id} className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="flex items-start gap-3">
                  <span className="text-2xl leading-none">{m.ikon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-base font-bold leading-tight">{m.ad}</div>
                    <div className="mt-1 text-xs">
                      <span className={`font-semibold ${durum.renk}`}>{durum.metin}</span>
                      {tarih && <span className="text-slate-400"> · {tarih}</span>}
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-slate-300">{icerikOzeti(icerik)}</p>
                  </div>
                  <span className="text-lg font-extrabold tabular-nums text-amber-300">
                    {fiyat === null ? '—' : para(fiyat)}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                  <button
                    onClick={() => setDuzenlenen({ id: m.id, tanim: tanimi(m) })}
                    className="rounded-lg bg-slate-100 px-3.5 py-2 font-semibold text-slate-900 hover:bg-white"
                  >
                    Düzenle
                  </button>
                  <button onClick={() => aktifCevir(m)} className={DUGME}>
                    {m.aktif ? 'Satışa kapat' : 'Satışa aç'}
                  </button>
                  <button
                    onClick={() => setDuzenlenen({ id: null, tanim: { ...tanimi(m), ad: `${m.ad} (kopya)`.slice(0, 60) } })}
                    className={DUGME}
                  >
                    Kopyala
                  </button>
                  {silinecek === m.id ? (
                    <>
                      <button
                        onClick={() => sil(m)}
                        className="rounded-lg bg-rose-600 px-3 py-2 font-semibold text-white hover:bg-rose-500"
                      >
                        Menüyü sil
                      </button>
                      <button
                        onClick={() => setSilinecek(null)}
                        className="rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800"
                      >
                        Vazgeç
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => setSilinecek(m.id)}
                      className="rounded-lg px-3 py-2 text-rose-300 hover:bg-rose-500/10"
                    >
                      Sil
                    </button>
                  )}
                  {menuler.length > 1 && (
                    <span className="ml-auto flex gap-1">
                      <button
                        onClick={() => tasi(i, -1)}
                        disabled={i === 0}
                        aria-label={`${m.ad} yukarı taşı`}
                        className="h-9 w-9 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        onClick={() => tasi(i, 1)}
                        disabled={i === menuler.length - 1}
                        aria-label={`${m.ad} aşağı taşı`}
                        className="h-9 w-9 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-30"
                      >
                        ↓
                      </button>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </main>
    </div>
  );
}
