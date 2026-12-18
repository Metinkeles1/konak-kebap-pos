'use client';

import { useState } from 'react';
import { para } from '@/lib/format';
import type { Urun, UrunGrubu } from '@/lib/menu';

// Menüye ürün/alternatif seçme penceresi. Peş peşe birden çok ürün eklenebilsin
// diye seçince kapanmaz; "Tamam" ile kapanır.
export function UrunSecici({
  baslik,
  gruplar,
  ilkKat,
  eklenenler,
  onSec,
  onKapat,
}: {
  baslik: string;
  gruplar: UrunGrubu[];
  ilkKat: string | undefined;
  eklenenler: string[];
  onSec: (u: Urun) => void;
  onKapat: () => void;
}) {
  const [kat, setKat] = useState(ilkKat ?? gruplar[0]?.key ?? '');
  const [ara, setAra] = useState('');
  const q = ara.trim().toLocaleLowerCase('tr');
  const urunler = q
    ? gruplar.flatMap((g) => g.urunler).filter((u) => u.name.toLocaleLowerCase('tr').includes(q))
    : (gruplar.find((g) => g.key === kat)?.urunler ?? []);
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      onClick={onKapat}
    >
      <div
        role="dialog"
        aria-label={baslik}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[85vh] w-full max-w-xl flex-col rounded-t-2xl border border-slate-700 bg-slate-900 sm:rounded-2xl"
      >
        <div className="shrink-0 space-y-3 border-b border-slate-800 p-4">
          <h2 className="text-base font-bold">{baslik}</h2>
          <input
            value={ara}
            onChange={(e) => setAra(e.target.value)}
            placeholder="Ürün ara"
            aria-label="Ürün ara"
            className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2.5 text-sm outline-none placeholder:text-slate-500 focus:border-amber-400"
          />
          {!q && (
            <div className="no-scrollbar flex gap-1 overflow-x-auto">
              {gruplar.map((g) => (
                <button
                  key={g.key}
                  onClick={() => setKat(g.key)}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ${
                    g.key === kat ? 'bg-slate-100 text-slate-900' : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {g.baslik}
                </button>
              ))}
            </div>
          )}
        </div>
        <ul className="no-scrollbar min-h-0 flex-1 divide-y divide-slate-800 overflow-y-auto px-4">
          {urunler.map((u) => (
            <li key={u.id}>
              <button
                onClick={() => onSec(u)}
                className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm hover:text-amber-200"
              >
                <span className="font-medium">{u.name}</span>
                <span className="tabular-nums text-slate-400">{para(u.price)}</span>
              </button>
            </li>
          ))}
          {urunler.length === 0 && (
            <li className="py-8 text-center text-sm text-slate-500">Bu adla satışta ürün yok.</li>
          )}
        </ul>
        <div className="shrink-0 border-t border-slate-800 p-4">
          {eklenenler.length > 0 && (
            <p className="mb-3 text-xs leading-relaxed text-slate-400">
              Eklenenler: {eklenenler.join(', ')}
            </p>
          )}
          <button
            onClick={onKapat}
            className="w-full rounded-xl bg-slate-100 py-2.5 text-sm font-bold text-slate-900 hover:bg-white"
          >
            Tamam
          </button>
        </div>
      </div>
    </div>
  );
}
