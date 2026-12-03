'use client';

import type { ReactNode } from 'react';
import { UNUTMA_MS, useTaslak, useUzakTaslak, uzakAktif } from '@/lib/taslak';

// Salon kartının köşesindeki gönderim durumu (masa ve gel-al kartı ortak):
//   ⚠ kırmızı     → gönderim/yazıcı/kayıt hatası (masayı açıp tekrar gönder)
//   ⟳ turuncu     → arka planda gönderiliyor
//   ✏️ n turuncu   → bu cihazda gönderilmemiş n ürün; UNUTMA_MS'den eskiyse yanıp söner
//   ✏️ mavi        → başka bir cihazda bu masaya sipariş giriliyor
// Depo bu cihazın localStorage'ı + diğer cihazların Pusher sinyali (src/lib/taslak.ts).
export function TaslakRozeti({ anahtar, now }: { anahtar: string; now: number }) {
  const t = useTaslak(anahtar);
  const uzak = useUzakTaslak(anahtar);

  const adet = t.kalemler.reduce((s, k) => s + k.adet, 0);
  let icerik: ReactNode = null;
  let sinif = '';

  if (t.durum === 'hata') {
    sinif = 'bg-rose-600 text-white animate-nabiz';
    icerik = <>⚠ {t.giden || adet ? 'Gönderilemedi' : 'Kontrol et'}</>;
  } else if (t.durum === 'gonderiliyor') {
    sinif = 'bg-orange-500 text-white';
    icerik = (
      <>
        <span className="h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-white border-t-transparent" />
        Gönderiliyor
      </>
    );
  } else if (adet > 0) {
    const enEski = Math.min(...t.kalemler.map((k) => k.zaman));
    const unutuldu = now - enEski > UNUTMA_MS;
    sinif = `bg-orange-500 text-white ${unutuldu ? 'animate-nabiz' : ''}`;
    icerik = (
      <>
        ✏️ {adet}
        {unutuldu && <span className="font-semibold"> · gönder!</span>}
      </>
    );
  } else if (uzakAktif(uzak, now)) {
    sinif = 'bg-sky-500/90 text-white';
    icerik = <>✏️ giriliyor</>;
  }

  if (!icerik) return null;
  return (
    <span
      className={`pointer-events-none absolute left-1/2 top-0 z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-[9px] font-bold leading-none shadow-md ${sinif}`}
    >
      {icerik}
    </span>
  );
}
