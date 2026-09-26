import { NextResponse } from 'next/server';
import { getHedefMasalar } from '@/lib/adisyon';

// Taşı/Birleştir modalı için hedef masalar (bu masa hariç). Masa açılışından
// ayrıldı: yalnız modal açılınca çağrılır.
export async function GET(req: Request) {
  const ham = new URL(req.url).searchParams.get('haric');
  const haric = Number(ham);
  if (!ham || !Number.isInteger(haric)) {
    return NextResponse.json({ error: 'haric gerekli' }, { status: 400 });
  }
  const masalar = await getHedefMasalar(haric);
  return NextResponse.json({ masalar }, { headers: { 'Cache-Control': 'no-store' } });
}
