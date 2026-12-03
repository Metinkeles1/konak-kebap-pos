import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getMenu } from '@/lib/menu';
import { fisHazirla, fisIlet } from '@/lib/gonder';
import { fisIstasyonlariTaze } from '@/lib/paket-fis';

// GERİYE UYUM: güncel istemci bunu ÇAĞIRMAZ — "Gönder" artık taslak sepeti
// kaydedip fişi aynı istekte basan /api/adisyon/gonder'dir. Deploy'dan önce
// yüklenmiş, hâlâ açık duran tablet sekmeleri (eski JS) bunu çağırır. Tüm
// cihazlar yenilendikten sonra silinebilir.
//
// Adisyonun fişli istasyonlara giden, henüz basılmamış adetlerini basar.
export async function POST(req: Request) {
  const { adisyonId } = await req.json().catch(() => ({}));
  if (typeof adisyonId !== 'number') {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }

  let istasyonlar;
  try {
    istasyonlar = await fisIstasyonlariTaze();
  } catch (e) {
    console.error('[mutfak/gonder]', (e as Error).message);
    return NextResponse.json(
      { error: 'Paket sistemine ulaşılamadı — internet bağlantısını kontrol edip tekrar deneyin.' },
      { status: 502 }
    );
  }
  if (istasyonlar.length === 0) {
    return NextResponse.json(
      { error: 'Fiş basan istasyon yok — paket sistemi → Ayarlar → İstasyonlar ekranından yazıcı seçin.' },
      { status: 409 }
    );
  }
  const katMap = new Map((await getMenu()).map((u) => [u.id, u.category]));

  const hazir = await db.$transaction((tx) => fisHazirla(tx, adisyonId, istasyonlar, katMap));
  if (hazir === null) {
    return NextResponse.json({ error: 'Adisyon bulunamadı' }, { status: 404 });
  }
  const y = await fisIlet(hazir);
  if (y.durum === 'hata') return NextResponse.json({ error: y.hata }, { status: 502 });
  return NextResponse.json({ ok: true, basilan: y.durum === 'basildi' ? y.basilan : [] });
}
