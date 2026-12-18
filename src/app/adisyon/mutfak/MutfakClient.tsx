'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useNow } from '@/lib/useNow';
import { ISTASYONLAR, ISTASYON_SIRA } from '@/lib/mutfak';
import type { MutfakKalem, MutfakSiparis } from '@/lib/mutfak-siparis';
import { porsiyonEtiket } from '@/lib/porsiyon';
import {
  MUTFAK_KANAL,
  OLAY_MUTFAK,
  OLAY_MUTFAK_IPTAL,
  pusherClient,
} from '@/lib/pusher-client';

// Ekran PASİF: kimse "hazır/alındı" işaretlemez. Her kalem siparişe girdikten
// sonra kendi istasyonunun süresi (ISTASYONLAR[*].ekranDk) kadar ekranda kalır,
// sonra kendiliğinden "Ekrandan düşenler" listesine iner (kaybolmaz).
const KIOSK_KEY = 'mutfak-kiosk-istasyon';
const BUYUK_KEY = 'mutfak-buyuk-mod';

type Baglanti = 'canli' | 'kopuk' | 'manuel';
type Gorunum = 'masa' | 'sutun' | 'toplu';

const IST_RENK: Record<string, { metin: string; nokta: string; rozet: string; bar: string }> = {
  izgara: { metin: 'text-orange-300', nokta: 'bg-orange-400', rozet: 'from-orange-500 to-red-600', bar: 'bg-orange-400' },
  firin: { metin: 'text-fuchsia-300', nokta: 'bg-fuchsia-400', rozet: 'from-fuchsia-500 to-purple-600', bar: 'bg-fuchsia-400' },
  ocak: { metin: 'text-sky-300', nokta: 'bg-sky-400', rozet: 'from-sky-500 to-blue-600', bar: 'bg-sky-400' },
};

function cipRenk(t: string): string {
  if (/ac[ıi]/i.test(t)) return 'bg-rose-500/10 text-rose-300';
  if (/(pi[şs]|orta|çıtır|az pi)/i.test(t)) return 'bg-amber-500/10 text-amber-300';
  return 'bg-slate-800 text-slate-300';
}

const dkHesap = (now: number, iso: string) => Math.floor((now - new Date(iso).getTime()) / 60000);
const ekranDk = (istasyon: string) => ISTASYONLAR[istasyon]?.ekranDk ?? 20;
// Kalem hâlâ ekranda mı (istasyon süresi dolmadı)?
const ekranda = (k: MutfakKalem, now: number) => now - new Date(k.zaman).getTime() < ekranDk(k.istasyon) * 60000;
const enEski = (ks: MutfakKalem[]) => ks.reduce((a, k) => (k.zaman < a ? k.zaman : a), ks[0].zaman);

// Ekrandan düşmüş kalemler (son listesi) — ne kadar geriye gösterilsin (dk).
const DUSEN_PENCERE_DK = 90;

export function MutfakClient({
  initial,
  urlIstasyon,
}: {
  initial: MutfakSiparis[];
  urlIstasyon: string | null; // ?istasyon=firin → açılışta o istasyona kilitlen
}) {
  const now = useNow(15000);
  const [siparisler, setSiparisler] = useState<MutfakSiparis[]>(initial);
  const [fIstasyon, setFIstasyon] = useState<string>('all');
  const [gorunum, setGorunum] = useState<Gorunum>('masa');
  const [kiosk, setKiosk] = useState<string | null>(null);
  const [buyuk, setBuyuk] = useState(false);
  const [baglanti, setBaglanti] = useState<Baglanti>('manuel');
  const [yeniSet, setYeniSet] = useState<Set<number>>(new Set());
  const [bildirim, setBildirim] = useState<string | null>(null);
  const [iptalUyari, setIptalUyari] = useState<string | null>(null);

  // Yeni tespiti KALEM bazlı: açık masaya eklenen ek sipariş de zil çaldırır.
  const gorulenKalemRef = useRef<Set<number>>(new Set(initial.flatMap((s) => s.kalemler.map((k) => k.id))));
  const gorulenAdisyonRef = useRef<Set<number>>(new Set(initial.map((s) => s.adisyonId)));
  const ilkYuklemeRef = useRef(true);

  // --- ses ---
  const actxRef = useRef<AudioContext | null>(null);
  const sesAc = useCallback(() => {
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      actxRef.current ??= new AC();
      if (actxRef.current.state === 'suspended') void actxRef.current.resume();
    } catch {
      /* ses yoksa sessiz geç */
    }
  }, []);
  const beep = useCallback((t: number, f: number, dur: number, vol: number, type: OscillatorType) => {
    const ctx = actxRef.current;
    if (!ctx) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.value = f;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }, []);
  // Yeni sipariş: uzun, dikkat çekici yükselen 3'lü zil ×3.
  const calYeni = useCallback(() => {
    const ctx = actxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime;
    const notalar = [784, 988, 1319];
    for (let tekrar = 0; tekrar < 3; tekrar++) {
      const base = t0 + tekrar * 0.85;
      notalar.forEach((f, i) => {
        beep(base + i * 0.16, f, 0.22, 0.26, 'triangle');
        beep(base + i * 0.16, f * 2, 0.22, 0.06, 'sine');
      });
    }
  }, [beep]);
  // İptal: alçak, inen ikaz (farklı, dikkat çeker).
  const calIkaz = useCallback(() => {
    const ctx = actxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const t0 = ctx.currentTime;
    [440, 330, 220].forEach((f, i) => beep(t0 + i * 0.18, f, 0.26, 0.3, 'sawtooth'));
  }, [beep]);

  useEffect(() => {
    const ac = () => sesAc();
    document.addEventListener('pointerdown', ac, { once: true });
    return () => document.removeEventListener('pointerdown', ac);
  }, [sesAc]);

  // Kiosk + büyük mod tercihini localStorage'dan oku (mount sonrası — salon deseni).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const k = urlIstasyon ?? localStorage.getItem(KIOSK_KEY);
    if (urlIstasyon) localStorage.setItem(KIOSK_KEY, urlIstasyon);
    if (k && ISTASYONLAR[k]) {
      setKiosk(k);
      setFIstasyon(k);
    }
    if (localStorage.getItem(BUYUK_KEY) === '1') setBuyuk(true);
  }, [urlIstasyon]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const bildirimBeklet = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bildir = useCallback((mesaj: string) => {
    setBildirim(mesaj);
    if (bildirimBeklet.current) clearTimeout(bildirimBeklet.current);
    bildirimBeklet.current = setTimeout(() => setBildirim(null), 2800);
  }, []);

  const iptalBeklet = useRef<ReturnType<typeof setTimeout> | null>(null);
  const iptalUyar = useCallback(
    (mesaj: string) => {
      setIptalUyari(mesaj);
      calIkaz();
      if (iptalBeklet.current) clearTimeout(iptalBeklet.current);
      iptalBeklet.current = setTimeout(() => setIptalUyari(null), 7000);
    },
    [calIkaz]
  );

  // Zil/iptal uyarısı yalnız ilgili istasyona: fırın ekranı kebap siparişini
  // duymaz. Pusher aboneliği her filtre değişiminde yeniden kurulmasın diye ref.
  const fIstasyonRef = useRef(fIstasyon);
  useEffect(() => {
    fIstasyonRef.current = fIstasyon;
  }, [fIstasyon]);

  // --- veri çekme + yeni sipariş tespiti ---
  const cekiyorRef = useRef(false);
  const refetch = useCallback(async () => {
    if (cekiyorRef.current) return;
    cekiyorRef.current = true;
    try {
      const r = await fetch('/api/mutfak', { cache: 'no-store' });
      if (!r.ok) return;
      const j = (await r.json()) as { siparisler: MutfakSiparis[] };
      const gelen = j.siparisler ?? [];
      const f = fIstasyonRef.current;
      // Bu ekranı ilgilendiren yeni kalemi olan siparişler.
      const yeniGelenler = gelen.filter((s) =>
        s.kalemler.some((k) => !gorulenKalemRef.current.has(k.id) && (f === 'all' || k.istasyon === f))
      );
      if (!ilkYuklemeRef.current && yeniGelenler.length > 0) {
        calYeni();
        const s0 = yeniGelenler[0];
        const ek = gorulenAdisyonRef.current.has(s0.adisyonId);
        bildir(
          yeniGelenler.length > 1
            ? `${yeniGelenler.length} masadan yeni sipariş`
            : `${ek ? 'Ek sipariş' : 'Yeni sipariş'} — ${s0.masaAd}`
        );
        setYeniSet((prev) => {
          const n = new Set(prev);
          yeniGelenler.forEach((s) => n.add(s.adisyonId));
          return n;
        });
        yeniGelenler.forEach((s) => {
          window.setTimeout(() => {
            setYeniSet((prev) => {
              const n = new Set(prev);
              n.delete(s.adisyonId);
              return n;
            });
          }, 30000);
        });
      }
      gelen.forEach((s) => {
        gorulenAdisyonRef.current.add(s.adisyonId);
        s.kalemler.forEach((k) => gorulenKalemRef.current.add(k.id));
      });
      ilkYuklemeRef.current = false;
      setSiparisler(gelen);
    } finally {
      cekiyorRef.current = false;
    }
  }, [calYeni, bildir]);

  const bekletRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refetchGecikmeli = useCallback(() => {
    if (bekletRef.current) clearTimeout(bekletRef.current);
    bekletRef.current = setTimeout(() => {
      bekletRef.current = null;
      void refetch();
    }, 300);
  }, [refetch]);

  // Pusher canlı senkron + bağlantı durumu + iptal uyarısı.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const pc = pusherClient;
    if (!pc) {
      setBaglanti('manuel');
      return;
    }
    const durum = () =>
      setBaglanti(pc.connection.state === 'connected' ? 'canli' : 'kopuk');
    pc.connection.bind('state_change', durum);
    durum();
    const ch = pc.subscribe(MUTFAK_KANAL);
    const onM = () => refetchGecikmeli();
    const onIptal = (p: { istasyon?: string | null; masaAd?: string; urunAd?: string; adet?: number; tur?: string }) => {
      const f = fIstasyonRef.current;
      if (f !== 'all' && p?.istasyon && p.istasyon !== f) return;
      const ad = p?.masaAd ?? 'Masa';
      const urun = p?.urunAd ?? 'ürün';
      iptalUyar(
        p?.tur === 'azalt'
          ? `${ad} · ${urun} azaltıldı (−${p?.adet ?? 1})`
          : `${ad} · ${urun} İPTAL${p?.adet ? ` ×${p.adet}` : ''}`
      );
    };
    ch.bind(OLAY_MUTFAK, onM);
    ch.bind(OLAY_MUTFAK_IPTAL, onIptal);
    return () => {
      pc.connection.unbind('state_change', durum);
      ch.unbind_all();
      pc.unsubscribe(MUTFAK_KANAL);
      if (bekletRef.current) clearTimeout(bekletRef.current);
    };
  }, [refetchGecikmeli, iptalUyar]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    const onFocus = () => void refetch();
    window.addEventListener('focus', onFocus);
    const t = setInterval(() => void refetch(), 20000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(t);
    };
  }, [refetch]);

  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const al = async () => {
      try {
        lock = await navigator.wakeLock?.request('screen');
      } catch {
        /* desteklenmiyorsa atla */
      }
    };
    void al();
    const onVis = () => {
      if (document.visibilityState === 'visible') void al();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      void lock?.release().catch(() => {});
    };
  }, []);

  // Kilit adres çubuğuna da yazılır (?istasyon=firin) → tablete yer imi olarak
  // eklenince her açılışta doğrudan o istasyon gelir.
  const kioskAyarla = (sta: string | null) => {
    const url = new URL(window.location.href);
    if (sta) url.searchParams.set('istasyon', sta);
    else url.searchParams.delete('istasyon');
    window.history.replaceState(null, '', url);
    if (sta) {
      localStorage.setItem(KIOSK_KEY, sta);
      setKiosk(sta);
      setFIstasyon(sta);
    } else {
      localStorage.removeItem(KIOSK_KEY);
      setKiosk(null);
      setFIstasyon('all');
    }
  };

  const buyukCevir = () => {
    setBuyuk((v) => {
      const yeni = !v;
      localStorage.setItem(BUYUK_KEY, yeni ? '1' : '0');
      return yeni;
    });
  };

  // --- türetilmiş görünüm verisi ---
  const istasyonGecerli = useCallback(
    (kat: string) => fIstasyon === 'all' || kat === fIstasyon,
    [fIstasyon]
  );

  // Eski sipariş önce (ilk gelen ilk çıkar).
  const sirala = useCallback(
    (list: MutfakSiparis[]) => [...list].sort((a, b) => enEski(a.kalemler).localeCompare(enEski(b.kalemler))),
    []
  );

  // Ekrandaki (süresi dolmamış) kalemler / düşenler — `now` 15 sn'de bir ilerler,
  // kartlar refetch beklemeden kendiliğinden düşer.
  const { aktif, dusen } = useMemo(() => {
    const aktif: MutfakSiparis[] = [];
    const dusen: MutfakSiparis[] = [];
    for (const s of siparisler) {
      const a = s.kalemler.filter((k) => ekranda(k, now));
      const d = s.kalemler.filter((k) => !ekranda(k, now) && dkHesap(now, k.zaman) < DUSEN_PENCERE_DK);
      if (a.length) aktif.push({ ...s, kalemler: a });
      if (d.length) dusen.push({ ...s, kalemler: d });
    }
    return { aktif, dusen };
  }, [siparisler, now]);

  const filtrele = useCallback(
    (list: MutfakSiparis[], st?: string) =>
      list
        .map((s) => ({
          ...s,
          kalemler: s.kalemler.filter((k) => (st ? k.istasyon === st : istasyonGecerli(k.istasyon))),
        }))
        .filter((s) => s.kalemler.length > 0),
    [istasyonGecerli]
  );

  // Masa görünümü: istasyon filtreli sipariş kartları.
  const gorunenSiparisler = useMemo(() => sirala(filtrele(aktif)), [aktif, filtrele, sirala]);

  // Ekrandan düşenler: en yeni düşen üstte.
  const gorunenDusen = useMemo(
    () => filtrele(dusen).sort((a, b) => enEski(b.kalemler).localeCompare(enEski(a.kalemler))),
    [dusen, filtrele]
  );

  // Sütun görünümü: her istasyon ayrı kolon.
  const sutunlar = useMemo(
    () =>
      ISTASYON_SIRA.filter((st) => istasyonGecerli(st)).map((st) => ({
        istasyon: ISTASYONLAR[st],
        siparisler: sirala(filtrele(aktif, st)),
      })),
    [aktif, istasyonGecerli, filtrele, sirala]
  );

  const ozet = useMemo(() => {
    const m = new Map<string, { istasyon: string; ad: string; adet: number }>();
    for (const s of gorunenSiparisler)
      for (const k of s.kalemler) {
        const key = k.istasyon + '|' + k.urunAd;
        const v = m.get(key) ?? { istasyon: k.istasyon, ad: k.urunAd, adet: 0 };
        v.adet += k.adet;
        m.set(key, v);
      }
    return [...m.values()].sort((a, b) => b.adet - a.adet);
  }, [gorunenSiparisler]);

  const topluListe = useMemo(() => {
    const m = new Map<
      string,
      { ad: string; istasyon: string; adet: number; cipler: Map<string, number>; masalar: string[] }
    >();
    for (const s of gorunenSiparisler)
      for (const k of s.kalemler) {
        const v =
          m.get(k.urunAd) ??
          { ad: k.urunAd, istasyon: k.istasyon, adet: 0, cipler: new Map<string, number>(), masalar: [] };
        v.adet += k.adet;
        v.masalar.push(`${s.masaAd} ·${k.adet}`);
        k.cipler.forEach((c) => v.cipler.set(c, (v.cipler.get(c) ?? 0) + k.adet));
        m.set(k.urunAd, v);
      }
    return [...m.values()].sort((a, b) => b.adet - a.adet);
  }, [gorunenSiparisler]);

  // İstasyon başına ekrandaki ürün adedi — sekmelerde rozet; usta kendi yükünü
  // ve diğer istasyonunkini tek bakışta görür.
  const istasyonYuk = useMemo(() => {
    const m: Record<string, number> = {};
    for (const st of ISTASYON_SIRA) m[st] = 0;
    for (const s of aktif) for (const k of s.kalemler) if (k.istasyon in m) m[k.istasyon] += k.adet;
    return m;
  }, [aktif]);

  // Aynı masanın diğer istasyon(lar)daki ekrandaki ürünleri — fırın kartında
  // "🔥 Izgara: 2× Adana" (lahmacun kebapla birlikte sıcak çıksın).
  const digerIstasyon = useMemo(() => {
    const m = new Map<number, Map<string, string[]>>();
    for (const s of aktif) {
      const ist = new Map<string, string[]>();
      for (const k of s.kalemler) ist.set(k.istasyon, [...(ist.get(k.istasyon) ?? []), `${k.adet}× ${k.urunAd}`]);
      m.set(s.adisyonId, ist);
    }
    return m;
  }, [aktif]);

  const acikSayi = gorunenSiparisler.length;
  // Kilitliyken tek istasyon var → "sütun" anlamsız; masa'ya düşür.
  const aktifGorunum: Gorunum = kiosk && gorunum === 'sutun' ? 'masa' : gorunum;
  // Görünür istasyon(lar)da ekrandaki toplam ürün adedi (özet zaten filtreli).
  const bekleyenAdet = ozet.reduce((a, o) => a + o.adet, 0);

  const pillCls = (sec: boolean) =>
    `rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${
      sec ? 'border-slate-100 bg-slate-100 text-slate-900' : 'border-slate-700 text-slate-300 hover:border-slate-500'
    }`;

  return (
    <div className="flex h-full min-h-0 flex-col bg-slate-950 text-slate-100">
      <style>{`
        @keyframes mk-pulse { 50% { opacity:.4 } }
        @keyframes mk-new { 50% { box-shadow:0 0 0 1px rgba(96,165,250,.8),0 0 34px -6px rgba(96,165,250,.9) } }
        @keyframes mk-alert { 0%,100% { opacity:1 } 50% { opacity:.55 } }
        .mk-new { animation: mk-new 1.4s ease-in-out 4; }
        .mk-dot { animation: mk-pulse 1.4s infinite; }
        .mk-alert { animation: mk-alert 1s ease-in-out infinite; }
      `}</style>

      {/* KIOSK HEADER — istasyona kilitliyken sade, odaklı tepe (navbar yok).
          Sadece istasyon kimliği, durum ve kilit-aç; mobil için tasarlandı. */}
      {kiosk && (
        <header className="relative z-20 shrink-0 border-b border-slate-800 bg-slate-950/90 px-4 py-3 backdrop-blur">
          <div className="flex items-center gap-3">
            <div
              className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-linear-to-br text-2xl shadow-lg ${IST_RENK[kiosk]?.rozet ?? ''}`}
            >
              {ISTASYONLAR[kiosk]?.ikon}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-xl font-black leading-none">{ISTASYONLAR[kiosk]?.ad}</h1>
                <span className="shrink-0 rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  🔒 kilitli
                </span>
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    baglanti === 'canli' ? 'mk-dot bg-emerald-400' : baglanti === 'kopuk' ? 'bg-rose-400' : 'bg-slate-500'
                  }`}
                />
                {acikSayi} masa · {bekleyenAdet} ürün
              </div>
              {/* Diğer istasyonların yükü — fırıncı ızgaranın ne kadar dolu olduğunu görür */}
              <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] font-semibold text-slate-500">
                {ISTASYON_SIRA.filter((st) => st !== kiosk && istasyonYuk[st] > 0).map((st) => (
                  <span key={st} className={IST_RENK[st]?.metin}>
                    {ISTASYONLAR[st].ikon} {ISTASYONLAR[st].ad}: {istasyonYuk[st]} ürün
                  </span>
                ))}
              </div>
            </div>
            <button
              onClick={() => kioskAyarla(null)}
              className="ml-auto flex h-11 shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-sm font-bold text-slate-300 transition-transform active:scale-95"
            >
              🔓 Kilit
            </button>
          </div>
          {/* Kompakt görünüm + büyüt — tek istasyonda sütun gereksiz, yalnız Masalar/Toplu */}
          <div className="mt-3 flex items-center gap-2">
            <div className="inline-flex flex-1 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1">
              {([['masa', 'Masalar'], ['toplu', 'Toplu']] as const).map(([k, ad]) => (
                <button
                  key={k}
                  onClick={() => setGorunum(k)}
                  className={`flex-1 rounded-lg px-3 py-2 text-sm font-bold transition-colors ${
                    aktifGorunum === k ? 'bg-amber-500 text-slate-900' : 'text-slate-400'
                  }`}
                >
                  {ad}
                </button>
              ))}
            </div>
            <button
              onClick={buyukCevir}
              className={`h-10 shrink-0 rounded-xl border px-3.5 text-sm font-bold transition-colors ${
                buyuk ? 'border-amber-400 text-amber-300' : 'border-slate-700 text-slate-400'
              }`}
              title="Uzaktan okuma için büyüt"
            >
              🔍
            </button>
          </div>
        </header>
      )}

      {/* ÜST BAR — normal (istasyona kilitli değilken tüm araçlar) */}
      {!kiosk && (
      <header className="relative z-20 shrink-0 border-b border-slate-800 bg-slate-950/85 px-4 py-3 backdrop-blur sm:px-6">
        <div className="flex items-center gap-3">
          <Link
            href="/adisyon"
            className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 text-sm font-medium text-slate-300 hover:bg-slate-800"
          >
            ← Salon
          </Link>
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-xl bg-linear-to-br from-amber-500 to-orange-600 text-xl shadow-lg shadow-orange-900/40">
              🔥
            </div>
            <div>
              <h1 className="text-lg font-extrabold leading-tight">Mutfak Ekranı</h1>
              <div className="text-xs text-slate-500">{acikSayi} masa · {bekleyenAdet} ürün</div>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={buyukCevir}
              className={`rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
                buyuk ? 'border-amber-400 text-amber-300' : 'border-slate-700 text-slate-400 hover:border-slate-500'
              }`}
              title="Uzaktan okuma için büyüt"
            >
              🔍 Büyük
            </button>
            <span
              className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold ${
                baglanti === 'canli'
                  ? 'border-emerald-500/30 text-emerald-300'
                  : baglanti === 'kopuk'
                    ? 'border-rose-500/40 text-rose-300'
                    : 'border-slate-700 text-slate-400'
              }`}
            >
              <i
                className={`h-2 w-2 rounded-full ${
                  baglanti === 'canli'
                    ? 'mk-dot bg-emerald-400'
                    : baglanti === 'kopuk'
                      ? 'bg-rose-400'
                      : 'bg-slate-500'
                }`}
              />
              {baglanti === 'canli' ? 'Canlı' : baglanti === 'kopuk' ? 'Bağlantı koptu' : 'Otomatik'}
            </span>
          </div>
        </div>

        {/* ARAÇ ÇUBUĞU */}
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
          {!kiosk && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">İstasyon</span>
              <div className="flex flex-wrap gap-1.5">
                {(['all', ...ISTASYON_SIRA] as string[]).map((s) => (
                  <button
                    key={s}
                    onClick={() => setFIstasyon(s)}
                    className={`${pillCls(fIstasyon === s)} inline-flex items-center gap-1.5`}
                  >
                    {s === 'all' ? 'Tümü' : `${ISTASYONLAR[s].ikon} ${ISTASYONLAR[s].ad}`}
                    {s !== 'all' && istasyonYuk[s] > 0 && (
                      <span
                        className={`rounded-full px-1.5 text-[11px] font-extrabold tabular-nums ${
                          fIstasyon === s ? 'bg-slate-900 text-slate-100' : 'bg-slate-800 text-slate-200'
                        }`}
                        title="Ekrandaki ürün"
                      >
                        {istasyonYuk[s]}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              {fIstasyon !== 'all' && (
                <button
                  onClick={() => kioskAyarla(fIstasyon)}
                  className="rounded-full border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-400 hover:border-amber-500/50 hover:text-amber-300"
                >
                  🔒 Bu istasyona kilitle
                </button>
              )}
            </div>
          )}

          <div className="ml-auto inline-flex gap-1 rounded-xl border border-slate-700 bg-slate-900 p-1">
            {([['masa', 'Masa'], ['sutun', 'Sütun'], ['toplu', 'Toplu']] as const).map(([k, ad]) => (
              <button
                key={k}
                onClick={() => setGorunum(k)}
                className={`rounded-lg px-4 py-2 text-sm font-bold transition-colors ${
                  gorunum === k ? 'bg-amber-500 text-slate-900' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {ad}
              </button>
            ))}
          </div>
        </div>
      </header>
      )}

      {/* İPTAL UYARISI */}
      {iptalUyari && (
        <div className="mx-4 mt-4 flex items-center gap-3 rounded-xl border border-rose-500/50 bg-rose-500/15 px-5 py-3.5 sm:mx-6">
          <span className="mk-alert text-xl">⚠</span>
          <span className="text-sm font-extrabold text-rose-200">{iptalUyari}</span>
          <button onClick={() => setIptalUyari(null)} className="ml-auto text-xs font-bold text-rose-300/70 hover:text-rose-200">
            kapat
          </button>
        </div>
      )}

      {/* SCROLL ALANI — flex-1 + min-h-0 + overflow-y-auto: içerik ekrandan uzun
          olunca body değil bu kutu kayar (toplu/masa/sütun hepsi scroll olur). */}
      <div className="min-h-0 flex-1 overflow-y-auto">
      {/* BÜYÜTÜLEBİLİR İÇERİK (özet + tahta) */}
      <div style={buyuk ? { zoom: 1.18 } : undefined}>
        {/* ÖZET ŞERİDİ */}
        <div className="no-scrollbar flex items-center gap-5 overflow-x-auto px-4 pt-5 sm:px-6">
          <span className="shrink-0 text-[11px] font-bold uppercase tracking-wide text-slate-500">Ekranda</span>
          {ozet.length === 0 ? (
            <span className="text-sm text-slate-500">Ürün yok</span>
          ) : (
            ozet.map((o, i) => (
              <div key={o.istasyon + o.ad} className="flex shrink-0 items-center gap-2.5">
                {i > 0 && <span className="h-6 w-px bg-slate-800" />}
                <span className={`h-1.5 w-1.5 rounded-full ${IST_RENK[o.istasyon]?.nokta ?? 'bg-slate-400'}`} />
                <span className="text-xl font-extrabold tabular-nums">{o.adet}</span>
                <span className="text-[13px] text-slate-400">{o.ad}</span>
              </div>
            ))
          )}
        </div>

        {/* TAHTA */}
        <main className="px-4 pb-20 pt-4 sm:px-6">
          {aktifGorunum === 'masa' &&
            (gorunenSiparisler.length === 0 ? (
              <Bos />
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {gorunenSiparisler.map((s) => (
                  <SiparisKart
                    key={s.adisyonId}
                    s={s}
                    now={now}
                    yeni={yeniSet.has(s.adisyonId)}
                    diger={digerIstasyon.get(s.adisyonId)}
                  />
                ))}
              </div>
            ))}

          {aktifGorunum === 'sutun' &&
            (sutunlar.every((c) => c.siparisler.length === 0) ? (
              <Bos />
            ) : (
              <div className="flex gap-4 overflow-x-auto pb-2">
                {sutunlar.map((c) => (
                  <div key={c.istasyon.key} className="flex w-80 shrink-0 flex-col gap-3">
                    <div className="sticky top-0 flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-4 py-2.5 backdrop-blur">
                      <span className="text-lg">{c.istasyon.ikon}</span>
                      <span className="font-extrabold">{c.istasyon.ad}</span>
                      <span className="ml-auto rounded-full bg-slate-800 px-2 py-0.5 text-xs font-bold tabular-nums text-slate-400">
                        {c.siparisler.length}
                      </span>
                    </div>
                    {c.siparisler.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-xs text-slate-600">
                        boş
                      </div>
                    ) : (
                      c.siparisler.map((s) => (
                        <SiparisKart
                          key={s.adisyonId}
                          s={s}
                          now={now}
                          yeni={yeniSet.has(s.adisyonId)}
                          diger={digerIstasyon.get(s.adisyonId)}
                        />
                      ))
                    )}
                  </div>
                ))}
              </div>
            ))}

          {aktifGorunum === 'toplu' &&
            (topluListe.length === 0 ? (
              <Bos />
            ) : (
              <div>
                <p className="mb-3 text-[13px] text-slate-500">
                  Usta görünümü — aynı ürün tüm masalardan toplanır, tek seferde hazırlanır.
                </p>
                {/* Responsive grid: mobilde 1, tablette 2, geniş ekranda 3 kolon —
                    kompakt kartlarla az scroll'da çok ürün görünür. */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {topluListe.map((r) => (
                    <div
                      key={r.ad}
                      className="flex items-start gap-3.5 rounded-2xl border border-slate-800 bg-slate-900 p-4"
                    >
                      <div
                        className={`grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-slate-950/60 text-3xl font-extrabold tabular-nums ${IST_RENK[r.istasyon]?.metin}`}
                      >
                        {r.adet}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-base font-extrabold leading-tight">{r.ad}</div>
                        {r.cipler.size > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {[...r.cipler.entries()].map(([t, n]) => (
                              <span key={t} className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${cipRenk(t)}`}>
                                {n}× {t}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {r.masalar.map((m, i) => (
                            <span key={i} className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold text-slate-400">
                              {m}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}

          {gorunenDusen.length > 0 && aktifGorunum !== 'toplu' && <DusenListe list={gorunenDusen} now={now} />}
        </main>
      </div>
      </div>

      {/* BİLDİRİM (toast) */}
      <div
        className={`pointer-events-none fixed bottom-7 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-slate-700 bg-slate-900 px-5 py-3.5 text-sm font-semibold shadow-2xl transition-all ${
          bildirim ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'
        }`}
      >
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-emerald-500/15 text-base">🔔</span>
        {bildirim}
      </div>
    </div>
  );
}

function Bos() {
  return <div className="py-24 text-center text-slate-500">Bu görünümde sipariş yok 🍽️</div>;
}

function SiparisKart({
  s,
  now,
  yeni,
  diger,
}: {
  s: MutfakSiparis; // ekrandaki kalemler (istasyon filtreli olabilir)
  now: number;
  yeni: boolean;
  diger: Map<string, string[]> | undefined; // masanın tüm istasyonlarındaki ekrandaki ürünler
}) {
  const ilk = enEski(s.kalemler);
  const dk = dkHesap(now, ilk);

  // Kart birden çok istasyon içeriyorsa (Tümü görünümü) kalemler istasyon başlıklarıyla
  // gruplanır; tek istasyonsa başlıksız.
  const kartIstasyonlar = ISTASYON_SIRA.filter((st) => s.kalemler.some((k) => k.istasyon === st));
  const grupla = kartIstasyonlar.length > 1;
  const digerleri = [...(diger ?? [])].filter(([st]) => !kartIstasyonlar.includes(st));

  // Ekranda kalma çubuğu: kartın en eski kalemi istasyon süresinin ne kadarını doldurdu.
  const ilkIst = s.kalemler.find((k) => k.zaman === ilk)?.istasyon ?? kartIstasyonlar[0];
  const doluluk = Math.min(1, (now - new Date(ilk).getTime()) / (ekranDk(ilkIst) * 60000));

  return (
    <div
      className={`flex flex-col overflow-hidden rounded-2xl border bg-slate-900 ${
        yeni ? 'mk-new border-blue-400/60' : 'border-slate-800'
      }`}
    >
      <div className="flex items-center gap-2.5 px-5 pb-3 pt-4">
        <span className="text-lg font-extrabold">{s.masaAd}</span>
        {s.tip === 'gelal' && (
          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-400">PAKET</span>
        )}
        {yeni && (
          <span className="rounded bg-blue-400 px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-slate-950">YENİ</span>
        )}
        <span className="ml-auto text-[13px] font-bold tabular-nums text-slate-400">
          {dk < 1 ? 'şimdi' : `${dk} dk`}
        </span>
      </div>

      <div className="px-5 pb-4">
        {kartIstasyonlar.map((st, i) => {
          const ks = s.kalemler.filter((k) => k.istasyon === st);
          const normal = ks.filter((k) => !k.ek);
          const ekler = ks.filter((k) => k.ek);
          return (
            <div key={st}>
              {grupla && (
                <div
                  className={`flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide ${
                    i > 0 ? 'mt-2 border-t border-slate-700 pt-3' : ''
                  } ${IST_RENK[st]?.metin}`}
                >
                  {ISTASYONLAR[st]?.ikon} {ISTASYONLAR[st]?.ad}
                </div>
              )}
              {normal.map((k) => (
                <KalemSatiri key={k.anahtar} k={k} />
              ))}
              {ekler.length > 0 && (
                <>
                  <div className="mt-3 border-t border-dashed border-slate-700 pt-3 text-[10.5px] font-extrabold uppercase tracking-wide text-amber-300">
                    ＋ Ek sipariş
                  </div>
                  {ekler.map((k) => (
                    <KalemSatiri key={k.anahtar} k={k} ek />
                  ))}
                </>
              )}
            </div>
          );
        })}

        {/* Aynı masanın diğer istasyonu — fırın/ızgara senkronu */}
        {digerleri.length > 0 && (
          <div className="mt-3 flex flex-col gap-1">
            {digerleri.map(([st, urunler]) => (
              <span key={st} className={`text-[11px] font-semibold ${IST_RENK[st]?.metin ?? 'text-slate-400'}`}>
                {ISTASYONLAR[st]?.ikon} {ISTASYONLAR[st]?.ad}&apos;da da: {urunler.join(', ')}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Ekranda kalma süresi — dolunca kart kendiliğinden düşer */}
      <div className="h-1 bg-slate-800">
        <div
          className={`h-full ${IST_RENK[ilkIst]?.bar ?? 'bg-slate-500'} opacity-60 transition-[width] duration-1000`}
          style={{ width: `${(1 - doluluk) * 100}%` }}
        />
      </div>
    </div>
  );
}

// Süresi dolup ekrandan düşen siparişler — kapalı başlar; usta "bu masanın
// kebabı neydi?" derse açıp bakar. Hiçbir şey kaybolmaz.
function DusenListe({ list, now }: { list: MutfakSiparis[]; now: number }) {
  return (
    <details className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/50">
      <summary className="cursor-pointer select-none px-5 py-3 text-sm font-bold text-slate-400">
        Ekrandan düşenler ({list.length}) — son {DUSEN_PENCERE_DK} dk
      </summary>
      <ul className="divide-y divide-slate-800 border-t border-slate-800">
        {list.map((s) => (
          <li key={s.adisyonId} className="flex items-baseline gap-3 px-5 py-2.5 text-sm">
            <span className="w-20 shrink-0 font-extrabold text-slate-300">{s.masaAd}</span>
            <span className="min-w-0 flex-1 text-slate-400">
              {s.kalemler.map((k) => `${k.adet}× ${k.urunAd}${k.ozelNot ? ` (${k.ozelNot})` : ''}`).join(', ')}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-slate-500">{dkHesap(now, enEski(s.kalemler))} dk önce</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function KalemSatiri({ k, ek }: { k: MutfakKalem; ek?: boolean }) {
  return (
    <div className={`flex w-full items-start gap-3 py-3 ${ek ? '' : 'border-t border-slate-800 first:border-t-0'}`}>
      <span className="min-w-8 text-2xl font-extrabold leading-none tabular-nums">{k.adet}×</span>
      <span className="min-w-0 flex-1">
        <span className="text-base font-bold leading-tight">
          {k.urunAd}
          {porsiyonEtiket(k.porsiyon) && (
            <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 align-middle text-[11px] font-bold text-amber-300">
              {porsiyonEtiket(k.porsiyon)?.toLocaleUpperCase('tr')}
            </span>
          )}
          {k.ikram && (
            <span className="ml-1.5 rounded bg-emerald-500/15 px-1.5 py-0.5 align-middle text-[11px] font-bold text-emerald-300">
              İKRAM
            </span>
          )}
        </span>
        {k.menuAd && (
          <span className="mt-0.5 block text-[12px] font-semibold text-violet-300">{k.menuAd}</span>
        )}
        {k.cipler.length > 0 && (
          <span className="mt-1.5 flex flex-wrap gap-1.5">
            {k.cipler.map((c) => (
              <span key={c} className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${cipRenk(c)}`}>
                {c}
              </span>
            ))}
          </span>
        )}
        {k.ozelNot && (
          <span className="mt-2 flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[12px] font-extrabold text-rose-200">
            ⚠ {k.ozelNot}
          </span>
        )}
      </span>
    </div>
  );
}
