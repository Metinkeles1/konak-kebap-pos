import { NextResponse } from 'next/server';
import { tetikle } from '@/lib/pusher-server';
import { TASLAK_KANAL, OLAY_TASLAK } from '@/lib/realtime';

// "Bu masaya gönderilmemiş sipariş giriliyor" sinyali — DB'ye YAZILMAZ, yalnız
// diğer cihazlara yayınlanır (salonda ✏️ rozeti, kasada "teyit et" uyarısı).
// Taslağın kendisi garsonun cihazında kalır; burada yalnız var/yok bilgisi var.
// Cihaz sinyali temizleyemeden kapanırsa alıcılar süre aşımıyla düşürür.
export async function POST(req: Request) {
  const g = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const anahtar = g?.anahtar;
  const cihaz = g?.cihaz;
  if (
    typeof anahtar !== 'string' ||
    !/^[ma]:\d{1,9}$/.test(anahtar) ||
    typeof g?.var !== 'boolean' ||
    typeof cihaz !== 'string' ||
    cihaz.length > 64
  ) {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }
  await tetikle(TASLAK_KANAL, OLAY_TASLAK, { anahtar, var: g.var, cihaz });
  return NextResponse.json({ ok: true });
}
