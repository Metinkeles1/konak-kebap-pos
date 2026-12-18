'use client';

import { useState, type ReactNode } from 'react';
import { para } from '@/lib/format';
import type { Urun, UrunGrubu } from '@/lib/menu';
import { PORSIYONLAR } from '@/lib/porsiyon';
import {
  ayriFiyat,
  menuBirimFiyat,
  parcaMetni,
  tanimOku,
  varsayilanIcerik,
  type MenuBolum,
  type MenuSecenek,
  type SetMenuTanim,
} from '@/lib/set-menu';
import { UrunSecici } from './UrunSecici';

const IKONLAR = ['🌙', '🍽️', '🔥', '🥙', '🍲', '👨‍👩‍👧', '🎉', '⭐'];

// Ürünün kategorisinden parça başlığı (tekil).
const BASLIK: Record<string, string> = {
  corba: 'Çorba',
  durum: 'Dürüm',
  kebap: 'Kebap',
  pide: 'Pide',
  lahmacun: 'Lahmacun',
  kilo: 'Kilo',
  meze: 'Meze',
  tatli: 'Tatlı',
  icecek: 'İçecek',
};

const PORSIYON_AD: Record<number, string> = { 0.5: 'Yarım', 1: 'Tam', 1.5: '1,5' };

let sayac = 0;
const yeniId = () => `${Date.now().toString(36)}${(++sayac).toString(36)}`;

const ALAN =
  'rounded-lg border border-slate-600 bg-slate-800 text-slate-100 outline-none placeholder:text-slate-500 focus:border-amber-400';
const ALAN_BOY = 'px-3 py-2.5 text-sm';
const KUCUK_ALAN = 'w-20 px-2.5 py-1.5 text-sm';

// Boşken "0" yazmayan ₺ / % girişi.
function SayiAlani({
  deger,
  onChange,
  etiket,
  className,
}: {
  deger: number;
  onChange: (n: number) => void;
  etiket: string;
  className: string;
}) {
  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      aria-label={etiket}
      value={deger || ''}
      placeholder="0"
      onChange={(e) => onChange(Math.max(0, Number(e.target.value) || 0))}
      className={`${ALAN} tabular-nums ${className}`}
    />
  );
}

function Baslik({ children }: { children: ReactNode }) {
  return <h2 className="mb-2 text-sm font-bold text-slate-200">{children}</h2>;
}

export function MenuFormu({
  yeni,
  ilk,
  gruplar,
  urunMap,
  onVazgec,
  onKaydet,
}: {
  yeni: boolean;
  ilk: SetMenuTanim;
  gruplar: UrunGrubu[];
  urunMap: ReadonlyMap<string, Urun>;
  onVazgec: () => void;
  onKaydet: (t: SetMenuTanim) => Promise<string | null>; // hata metni ya da null
}) {
  const [t, setT] = useState(ilk);
  const [hata, setHata] = useState<string | null>(null);
  const [kaydediliyor, setKaydediliyor] = useState(false);
  const [cikisSor, setCikisSor] = useState(false);
  // Ürün seçici: 'yeni' = her ürün menüye yeni parça; bölüm id'si = o parçaya alternatif.
  const [secici, setSecici] = useState<string | null>(null);

  const degistir = (v: Partial<SetMenuTanim>) => {
    setHata(null);
    setT((s) => ({ ...s, ...v }));
  };
  const bolumDegistir = (id: string, f: (b: MenuBolum) => MenuBolum) => {
    setHata(null);
    setT((s) => ({ ...s, bolumler: s.bolumler.map((b) => (b.id === id ? f(b) : b)) }));
  };

  function urunSec(u: Urun) {
    const s: MenuSecenek = {
      id: yeniId(),
      urunId: u.id,
      urunAd: u.name,
      porsiyon: 1,
      adet: 1,
      ekFiyat: 0,
    };
    if (secici === 'yeni') {
      const b: MenuBolum = {
        id: yeniId(),
        baslik: BASLIK[u.category] ?? u.name,
        zorunlu: true,
        cikarIndirim: 0,
        varsayilanId: s.id,
        secenekler: [s],
      };
      degistir({ bolumler: [...t.bolumler, b] });
    } else if (secici) {
      // Alternatif, parçanın ilk seçeneğiyle aynı porsiyonda başlar (yarım Adana / yarım Urfa).
      bolumDegistir(secici, (b) => ({
        ...b,
        secenekler: [
          ...b.secenekler,
          { ...s, porsiyon: u.portionable ? (b.secenekler[0]?.porsiyon ?? 1) : 1 },
        ],
      }));
    }
  }

  function secenekSil(b: MenuBolum, sid: string) {
    const kalan = b.secenekler.filter((s) => s.id !== sid);
    if (kalan.length === 0) {
      degistir({ bolumler: t.bolumler.filter((x) => x.id !== b.id) });
      return;
    }
    bolumDegistir(b.id, (x) => ({
      ...x,
      secenekler: kalan,
      varsayilanId: x.varsayilanId === sid ? kalan[0].id : x.varsayilanId,
    }));
  }

  function bolumTasi(i: number, yon: -1 | 1) {
    const l = [...t.bolumler];
    [l[i], l[i + yon]] = [l[i + yon], l[i]];
    degistir({ bolumler: l });
  }

  async function kaydet() {
    const r = tanimOku(t);
    if ('hata' in r) {
      setHata(r.hata);
      return;
    }
    setKaydediliyor(true);
    const h = await onKaydet(r.tanim);
    // Başarıda form kapanır (bileşen kalkar).
    if (h) {
      setHata(h);
      setKaydediliyor(false);
    }
  }

  // Varsayılan içerikle: ürünler ayrı ayrı ne tutardı, menü ne tutuyor.
  const urunFiyat = (id: string) => urunMap.get(id)?.price;
  const { icerik } = varsayilanIcerik(t, () => true);
  const ayri = ayriFiyat(icerik, urunFiyat);
  const fiyat = menuBirimFiyat(t, icerik, urunFiyat);
  const kazanc = fiyat === null ? 0 : ayri - fiyat;

  const seciciBolum = t.bolumler.find((b) => b.id === secici);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-950 text-slate-100">
      <header className="flex shrink-0 flex-wrap items-center gap-3 border-b border-slate-800 bg-slate-900/80 px-3 py-2.5 sm:px-4 sm:py-3">
        {cikisSor ? (
          <>
            <span className="text-sm font-semibold text-amber-200">Değişiklikler kaydedilmedi.</span>
            <button
              onClick={onVazgec}
              className="ml-auto rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-500"
            >
              Kaydetmeden çık
            </button>
            <button
              onClick={() => setCikisSor(false)}
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800"
            >
              Düzenlemeye dön
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => (t === ilk ? onVazgec() : setCikisSor(true))}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
            >
              ← Menüler
            </button>
            <h1 className="truncate text-base font-bold sm:text-lg">
              {yeni ? 'Yeni menü' : 'Menüyü düzenle'}
            </h1>
          </>
        )}
      </header>

      <main className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-7 p-3 sm:p-4">
          <section>
            <Baslik>Menünün adı</Baslik>
            <input
              value={t.ad}
              maxLength={60}
              onChange={(e) => degistir({ ad: e.target.value })}
              placeholder="Örn. Ramazan Menüsü"
              aria-label="Menünün adı"
              className={`${ALAN} w-full px-3 py-2.5 text-base font-semibold`}
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {IKONLAR.map((i) => (
                <button
                  key={i}
                  onClick={() => degistir({ ikon: i })}
                  aria-label={`Simge ${i}`}
                  aria-pressed={t.ikon === i}
                  className={`h-10 w-10 rounded-lg text-xl ${
                    t.ikon === i ? 'bg-amber-400/20 ring-2 ring-amber-400' : 'bg-slate-800 hover:bg-slate-700'
                  }`}
                >
                  {i}
                </button>
              ))}
            </div>
            <input
              value={t.aciklama ?? ''}
              maxLength={200}
              onChange={(e) => degistir({ aciklama: e.target.value || null })}
              placeholder="Garsona kısa açıklama (isteğe bağlı)"
              aria-label="Açıklama"
              className={`${ALAN} ${ALAN_BOY} mt-2 w-full`}
            />
          </section>

          <section>
            <Baslik>Menünün içindekiler</Baslik>
            {t.bolumler.length === 0 && (
              <p className="mb-3 text-sm leading-relaxed text-slate-400">
                Menüye girecek ürünleri ekle. Sonra her birine alternatif koyabilirsin (Adana yerine Urfa
                gibi).
              </p>
            )}
            <ul className="space-y-3">
              {t.bolumler.map((b, i) => (
                <BolumKarti
                  key={b.id}
                  bolum={b}
                  urunMap={urunMap}
                  ilkMi={i === 0}
                  sonMu={i === t.bolumler.length - 1}
                  onTasi={(yon) => bolumTasi(i, yon)}
                  onDegistir={(f) => bolumDegistir(b.id, f)}
                  onSecenekSil={(sid) => secenekSil(b, sid)}
                  onAlternatif={() => setSecici(b.id)}
                />
              ))}
            </ul>
            <button
              onClick={() => setSecici('yeni')}
              className="mt-3 w-full rounded-xl border-2 border-dashed border-slate-700 py-3.5 text-sm font-bold text-slate-200 hover:border-slate-500 hover:bg-slate-900"
            >
              Ürün ekle
            </button>
          </section>

          <section>
            <Baslik>Fiyat</Baslik>
            <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-slate-800 p-1 text-sm font-semibold">
              {(
                [
                  ['sabit', 'Sabit fiyat'],
                  ['urunler', 'Ürün toplamından indirim'],
                ] as const
              ).map(([k, ad]) => (
                <button
                  key={k}
                  onClick={() => degistir({ fiyatTip: k })}
                  aria-pressed={t.fiyatTip === k}
                  className={`rounded-md px-2 py-2 ${
                    t.fiyatTip === k ? 'bg-slate-100 text-slate-900' : 'text-slate-300'
                  }`}
                >
                  {ad}
                </button>
              ))}
            </div>
            {t.fiyatTip === 'sabit' ? (
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <SayiAlani
                  etiket="Menü fiyatı"
                  deger={t.fiyat}
                  onChange={(n) => degistir({ fiyat: n })}
                  className="w-36 px-3 py-2.5 text-lg font-bold"
                />
                ₺
              </label>
            ) : (
              <label className="flex items-center gap-2 text-sm text-slate-300">
                <SayiAlani
                  etiket="İndirim yüzdesi"
                  deger={t.indirimYuzde}
                  onChange={(n) => degistir({ indirimYuzde: Math.min(100, n) })}
                  className="w-28 px-3 py-2.5 text-lg font-bold"
                />
                % indirim. Ürün fiyatları değişince menü de değişir.
              </label>
            )}
            {t.bolumler.length > 0 && (
              <p className="mt-3 text-sm tabular-nums text-slate-400">
                Ayrı ayrı alınsa {para(ayri)}
                {fiyat !== null && fiyat > 0 && (
                  <>
                    , menü <b className="text-amber-300">{para(fiyat)}</b>.{' '}
                    {kazanc > 0.5 && (
                      <span className="text-emerald-300">Müşteri {para(kazanc)} kazançlı.</span>
                    )}
                    {kazanc < -0.5 && (
                      <span className="text-rose-300">Menü, ayrı almaktan {para(-kazanc)} daha pahalı.</span>
                    )}
                  </>
                )}
              </p>
            )}
          </section>

          <section>
            <Baslik>Hangi tarihlerde satılsın</Baslik>
            <div className="flex flex-wrap items-end gap-3 text-xs text-slate-400">
              <label className="flex flex-col gap-1">
                İlk gün
                <input
                  type="date"
                  value={t.baslangic ?? ''}
                  onChange={(e) => degistir({ baslangic: e.target.value || null })}
                  className={`${ALAN} ${ALAN_BOY} scheme-dark`}
                />
              </label>
              <label className="flex flex-col gap-1">
                Son gün
                <input
                  type="date"
                  value={t.bitis ?? ''}
                  onChange={(e) => degistir({ bitis: e.target.value || null })}
                  className={`${ALAN} ${ALAN_BOY} scheme-dark`}
                />
              </label>
            </div>
            <p className="mt-2 text-xs text-slate-400">
              Boş bırakırsan her gün satılır. Son günden sonra sipariş ekranından kendiliğinden kalkar.
            </p>
            <label className="mt-4 flex items-center gap-2.5 text-sm text-slate-200">
              <input
                type="checkbox"
                checked={t.aktif}
                onChange={(e) => degistir({ aktif: e.target.checked })}
                className="h-4 w-4 accent-emerald-500"
              />
              Satışa açık
            </label>
          </section>
        </div>
      </main>

      <footer className="pb-safe shrink-0 border-t border-slate-800 bg-slate-900/80 px-3 pt-3 sm:px-4">
        <div className="mx-auto max-w-3xl">
          {hata && <p className="mb-2 text-sm font-medium text-rose-300">{hata}</p>}
          <button
            onClick={() => void kaydet()}
            disabled={kaydediliyor}
            className="w-full rounded-xl bg-emerald-600 py-3 text-base font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
          >
            {kaydediliyor ? 'Kaydediliyor…' : 'Menüyü kaydet'}
          </button>
        </div>
      </footer>

      {secici && (
        <UrunSecici
          baslik={seciciBolum ? `${seciciBolum.baslik} için alternatif` : 'Menüye ürün ekle'}
          gruplar={gruplar}
          // Alternatif ararken aynı kategori açık gelir.
          ilkKat={seciciBolum ? urunMap.get(seciciBolum.secenekler[0].urunId)?.category : undefined}
          eklenenler={
            seciciBolum
              ? seciciBolum.secenekler.map((s) => parcaMetni({ ...s, not: null }))
              : t.bolumler.map((b) => parcaMetni({ ...b.secenekler[0], not: null }))
          }
          onSec={urunSec}
          onKapat={() => setSecici(null)}
        />
      )}
    </div>
  );
}

// Menünün bir parçası: ürün(ler), porsiyon/adet, varsayılan, çıkarılabilirlik.
function BolumKarti({
  bolum: b,
  urunMap,
  ilkMi,
  sonMu,
  onTasi,
  onDegistir,
  onSecenekSil,
  onAlternatif,
}: {
  bolum: MenuBolum;
  urunMap: ReadonlyMap<string, Urun>;
  ilkMi: boolean;
  sonMu: boolean;
  onTasi: (yon: -1 | 1) => void;
  onDegistir: (f: (b: MenuBolum) => MenuBolum) => void;
  onSecenekSil: (sid: string) => void;
  onAlternatif: () => void;
}) {
  const coklu = b.secenekler.length > 1 || !b.zorunlu; // garsonun seçeceği bir şey var mı
  const secenekDegistir = (sid: string, v: Partial<MenuSecenek>) =>
    onDegistir((x) => ({
      ...x,
      secenekler: x.secenekler.map((s) => (s.id === sid ? { ...s, ...v } : s)),
    }));
  const cikarilabilirCevir = (cikarilabilir: boolean) =>
    onDegistir((x) => ({
      ...x,
      zorunlu: !cikarilabilir,
      cikarIndirim: cikarilabilir ? x.cikarIndirim : 0,
      varsayilanId: cikarilabilir ? x.varsayilanId : (x.varsayilanId ?? x.secenekler[0].id),
    }));
  const okDugme = 'h-9 w-9 rounded-lg text-slate-400 hover:bg-slate-800 disabled:opacity-30';
  const adetDugme = 'h-9 w-9 rounded-lg bg-slate-800 font-bold hover:bg-slate-700 disabled:opacity-30';

  return (
    <li className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
      <div className="flex items-center gap-1.5">
        <input
          value={b.baslik}
          maxLength={60}
          onChange={(e) => onDegistir((x) => ({ ...x, baslik: e.target.value }))}
          aria-label="Parça başlığı"
          className="min-w-0 flex-1 rounded-md border border-slate-800 bg-transparent px-2 py-1.5 text-sm font-bold outline-none hover:border-slate-700 focus:border-amber-400"
        />
        <button onClick={() => onTasi(-1)} disabled={ilkMi} aria-label={`${b.baslik} yukarı taşı`} className={okDugme}>
          ↑
        </button>
        <button onClick={() => onTasi(1)} disabled={sonMu} aria-label={`${b.baslik} aşağı taşı`} className={okDugme}>
          ↓
        </button>
      </div>

      <ul className="mt-1 divide-y divide-slate-800">
        {b.secenekler.map((s) => {
          const u = urunMap.get(s.urunId);
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <label className="flex min-w-40 flex-1 items-center gap-2.5 text-sm">
                {coklu && (
                  <input
                    type="radio"
                    name={`v-${b.id}`}
                    checked={b.varsayilanId === s.id}
                    onChange={() => onDegistir((x) => ({ ...x, varsayilanId: s.id }))}
                    className="h-4 w-4 shrink-0 accent-amber-400"
                  />
                )}
                <span className="min-w-0">
                  <span className="font-medium">{s.urunAd}</span>
                  {u ? (
                    <span className="ml-1.5 text-xs tabular-nums text-slate-400">{para(u.price)}</span>
                  ) : (
                    <span className="ml-1.5 text-xs text-rose-300">şu an satışta değil</span>
                  )}
                </span>
              </label>

              {(u?.portionable || s.porsiyon !== 1) && (
                <div className="flex rounded-lg bg-slate-800 p-0.5">
                  {PORSIYONLAR.map((p) => (
                    <button
                      key={p}
                      onClick={() => secenekDegistir(s.id, { porsiyon: p })}
                      aria-pressed={s.porsiyon === p}
                      className={`rounded-md px-2.5 py-2 text-xs font-semibold ${
                        s.porsiyon === p ? 'bg-slate-100 text-slate-900' : 'text-slate-300'
                      }`}
                    >
                      {PORSIYON_AD[p]}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-1">
                <button
                  onClick={() => secenekDegistir(s.id, { adet: Math.max(1, s.adet - 1) })}
                  disabled={s.adet <= 1}
                  aria-label="Adet azalt"
                  className={adetDugme}
                >
                  −
                </button>
                <span className="w-8 text-center text-sm font-bold tabular-nums">{s.adet}×</span>
                <button
                  onClick={() => secenekDegistir(s.id, { adet: Math.min(99, s.adet + 1) })}
                  aria-label="Adet artır"
                  className={adetDugme}
                >
                  +
                </button>
              </div>

              {coklu && (
                <label className="flex items-center gap-1.5 text-xs text-slate-400">
                  Fark +₺
                  <SayiAlani
                    etiket={`${s.urunAd} seçilirse eklenecek fark`}
                    deger={s.ekFiyat}
                    onChange={(n) => secenekDegistir(s.id, { ekFiyat: n })}
                    className={KUCUK_ALAN}
                  />
                </label>
              )}

              <button
                onClick={() => onSecenekSil(s.id)}
                aria-label={`${s.urunAd} çıkar`}
                className="h-9 w-9 rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
              >
                ✕
              </button>
            </li>
          );
        })}
        {!b.zorunlu && (
          <li className="py-2.5">
            <label className="flex items-center gap-2.5 text-sm text-slate-300">
              <input
                type="radio"
                name={`v-${b.id}`}
                checked={b.varsayilanId === null}
                onChange={() => onDegistir((x) => ({ ...x, varsayilanId: null, cikarIndirim: 0 }))}
                className="h-4 w-4 accent-amber-400"
              />
              Menüye dahil değil, istenirse eklenir
            </label>
          </li>
        )}
      </ul>

      {coklu && (
        <p className="text-xs text-slate-400">İşaretli olan, menüye tek dokunulduğunda gelir.</p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-800 pt-3 text-sm">
        <button
          onClick={onAlternatif}
          className="rounded-lg border border-slate-600 px-3 py-1.5 font-semibold text-sky-300 hover:bg-slate-800"
        >
          Alternatif ekle
        </button>
        <label className="flex items-center gap-2 text-slate-300">
          <input
            type="checkbox"
            checked={!b.zorunlu}
            onChange={(e) => cikarilabilirCevir(e.target.checked)}
            className="h-4 w-4 accent-amber-400"
          />
          Müşteri istemezse çıkarılabilir
        </label>
        {!b.zorunlu && b.varsayilanId !== null && (
          <label className="flex items-center gap-1.5 text-xs text-slate-400">
            Çıkarınca düş −₺
            <SayiAlani
              etiket={`${b.baslik} çıkarılınca düşülecek tutar`}
              deger={b.cikarIndirim}
              onChange={(n) => onDegistir((x) => ({ ...x, cikarIndirim: n }))}
              className={KUCUK_ALAN}
            />
          </label>
        )}
      </div>
    </li>
  );
}
