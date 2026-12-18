'use client';

import { memo, useState } from 'react';
import { para } from '@/lib/format';
import { mutfakGruplari, tekliGrupSecenekleri } from '@/lib/mutfak';
import type { Urun } from '@/lib/menu';
import {
  parcaMetni,
  secenekKalemi,
  setMenuUrunId,
  type MenuKalemi,
  type SetMenu,
} from '@/lib/set-menu';

// Sipariş ekranındaki "Menüler" sekmesi. Karta dokun → varsayılan içerikle ANINDA
// eklenir. "Seçerek ekle" → ayrı satır olarak ekler ve özelleştirme penceresini açar.

export type SatistakiMenu = {
  tanim: SetMenu;
  icerik: MenuKalemi[]; // tek dokunuşta eklenecek varsayılan içerik
  fiyat: number;
  eksik: string | null; // zorunlu parçanın hiçbir seçeneği satışta değil → eklenemez
};

export const SetMenuKartlari = memo(function SetMenuKartlari({
  menuler,
  adetler,
  onEkle,
  onSecerekEkle,
}: {
  menuler: SatistakiMenu[];
  adetler: Record<string, number>;
  onEkle: (m: SatistakiMenu) => void;
  onSecerekEkle: (m: SatistakiMenu) => void;
}) {
  return (
    <div className="grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {menuler.map((m) => {
        const adet = adetler[setMenuUrunId(m.tanim.id)] ?? 0;
        return (
          <div
            key={m.tanim.id}
            className={`flex flex-col overflow-hidden rounded-xl border bg-slate-900/50 ${
              adet > 0 ? 'border-amber-400 ring-2 ring-amber-400/40' : 'border-slate-800'
            } ${m.eksik ? 'opacity-50' : ''}`}
          >
            <button
              type="button"
              disabled={!!m.eksik}
              onClick={() => onEkle(m)}
              className="flex flex-1 flex-col gap-2 p-3.5 text-left transition-colors enabled:hover:bg-slate-800/50 enabled:active:bg-slate-800"
            >
              <span className="flex w-full items-start gap-2.5">
                <span className="text-2xl leading-none">{m.tanim.ikon}</span>
                <span className="min-w-0 flex-1 text-base font-bold leading-tight">{m.tanim.ad}</span>
                {adet > 0 && (
                  <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-amber-400 px-1.5 text-xs font-black tabular-nums text-slate-900">
                    {adet}
                  </span>
                )}
                <span className="text-lg font-extrabold leading-tight tabular-nums text-amber-300">
                  {para(m.fiyat)}
                </span>
              </span>
              {m.tanim.aciklama && (
                <span className="text-xs text-slate-400">{m.tanim.aciklama}</span>
              )}
              <span className="text-[13px] leading-relaxed text-slate-300">
                {m.icerik.map(parcaMetni).join(' · ')}
              </span>
              {m.eksik && (
                <span className="text-xs font-semibold text-rose-300">{m.eksik} tükendi</span>
              )}
            </button>
            <button
              type="button"
              disabled={!!m.eksik}
              onClick={() => onSecerekEkle(m)}
              className="border-t border-slate-800 py-2.5 text-sm font-semibold text-sky-300 enabled:hover:bg-sky-500/10"
            >
              Seçerek ekle
            </button>
          </div>
        );
      })}
    </div>
  );
});

const CIP = 'rounded-full px-3 py-1.5 text-xs font-medium';
const CIP_ACIK = 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/50';
const CIP_KAPALI = 'bg-slate-800 text-slate-300 hover:bg-slate-700';

const notListesi = (not: string | null) =>
  (not ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// Hesaptaki menü satırını özelleştirme: her bölümde seçenek değiştir / çıkar, her
// parçaya kendi mutfak notu (Adana acısız, et az pişmiş…).
export function SetMenuIcerikDuzenle({
  tanim,
  icerik,
  urunMap,
  onChange,
}: {
  tanim: SetMenu | undefined; // silinmişse yalnız notlar düzenlenir
  icerik: MenuKalemi[];
  urunMap: ReadonlyMap<string, Urun>;
  onChange: (icerik: MenuKalemi[]) => void;
}) {
  const [notAcik, setNotAcik] = useState<string | null>(null); // bolumId

  // Tanımda artık olmayan bölümlerin parçaları da korunur (satır kopyası).
  const yetim = icerik.filter((k) => !tanim?.bolumler.some((b) => b.id === k.bolumId));

  function yaz(bolumId: string, yeni: MenuKalemi | null) {
    const kalan = icerik.filter((k) => k.bolumId !== bolumId);
    if (yeni) kalan.push(yeni);
    if (kalan.length === 0) return; // boş menü olmaz (satırı silmek için "Kalemi sil")
    const sira = new Map(tanim?.bolumler.map((b, i) => [b.id, i]));
    const eski = new Map(icerik.map((k, i) => [k.bolumId, i]));
    const yer = (k: MenuKalemi) => sira.get(k.bolumId) ?? 1000 + (eski.get(k.bolumId) ?? 0);
    onChange(kalan.sort((a, b) => yer(a) - yer(b)));
  }

  function notCevir(k: MenuKalemi, n: string) {
    let notlar = notListesi(k.not);
    if (notlar.includes(n)) notlar = notlar.filter((x) => x !== n);
    else {
      const tekli = tekliGrupSecenekleri(urunMap.get(k.urunId)?.category, n) ?? [];
      notlar = [...notlar.filter((x) => !tekli.includes(x)), n];
    }
    yaz(k.bolumId, { ...k, not: notlar.join(', ') || null });
  }

  const notAlani = (k: MenuKalemi) => {
    const notlar = notListesi(k.not);
    const acik = notAcik === k.bolumId;
    return (
      <div className="mt-2">
        <button
          type="button"
          onClick={() => setNotAcik(acik ? null : k.bolumId)}
          className="text-left text-xs font-medium text-slate-400 hover:text-slate-200"
        >
          {notlar.length > 0 ? (
            <span className="text-amber-300">{notlar.join(', ')}</span>
          ) : (
            'Mutfak notu ekle'
          )}{' '}
          {acik ? '▴' : '▾'}
        </button>
        {acik && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {mutfakGruplari(urunMap.get(k.urunId)?.category)
              .flatMap((g) => g.secenekler)
              .map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => notCevir(k, n)}
                  aria-pressed={notlar.includes(n)}
                  className={`${CIP} ${notlar.includes(n) ? CIP_ACIK : CIP_KAPALI}`}
                >
                  {n}
                </button>
              ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="mt-4 divide-y divide-slate-800 border-y border-slate-800">
      {tanim?.bolumler.map((b) => {
        const secili = icerik.find((k) => k.bolumId === b.id);
        return (
          <div key={b.id} className="py-3">
            <div className="mb-2 text-sm font-semibold text-slate-200">{b.baslik}</div>
            <div className="flex flex-wrap gap-1.5">
              {b.secenekler.map((s) => {
                const aktif = secili?.secenekId === s.id;
                const satista = urunMap.has(s.urunId);
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={!satista && !aktif}
                    aria-pressed={aktif}
                    onClick={() => !aktif && yaz(b.id, secenekKalemi(b, s))}
                    className={`rounded-lg border px-3 py-2 text-left text-sm font-medium disabled:opacity-40 ${
                      aktif
                        ? 'border-sky-400 bg-sky-400/10 text-sky-200'
                        : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {parcaMetni({ ...s, not: null })}
                    {s.ekFiyat > 0 && (
                      <span className="ml-1.5 text-xs tabular-nums text-amber-300">+{para(s.ekFiyat)}</span>
                    )}
                    {!satista && <span className="ml-1.5 text-xs text-rose-300">tükendi</span>}
                  </button>
                );
              })}
              {!b.zorunlu && (
                <button
                  type="button"
                  aria-pressed={!secili}
                  onClick={() => yaz(b.id, null)}
                  className={`rounded-lg border px-3 py-2 text-sm font-medium ${
                    !secili
                      ? 'border-rose-400 bg-rose-400/10 text-rose-200'
                      : 'border-slate-700 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  İstemiyor
                  {b.varsayilanId !== null && b.cikarIndirim > 0 && (
                    <span className="ml-1.5 text-xs tabular-nums">−{para(b.cikarIndirim)}</span>
                  )}
                </button>
              )}
            </div>
            {secili && notAlani(secili)}
          </div>
        );
      })}
      {yetim.map((k) => (
        <div key={k.bolumId} className="py-3">
          <div className="text-sm font-semibold text-slate-200">{parcaMetni({ ...k, not: null })}</div>
          {notAlani(k)}
        </div>
      ))}
    </div>
  );
}
