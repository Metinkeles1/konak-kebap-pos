import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { masaAdisyonuAc } from '@/lib/masa-adisyon';
import { tetikle } from '@/lib/pusher-server';
import { SALON_KANAL, OLAY_MASA } from '@/lib/realtime';

// GERİYE UYUM: güncel istemci bu route'u ÇAĞIRMAZ — boş masanın ilk ürünü
// /api/kalem'e masaId ile gider ve adisyon orada açılır. Deploy'dan önce
// yüklenmiş, hâlâ açık duran tablet sekmeleri (eski JS) ilk üründen önce bunu
// çağırır; 404 alırlarsa sekme tamamen yenilenene dek boş masaya ürün
// ekleyemezler. Tüm cihazlar yenilendikten sonra silinebilir.
export async function POST(req: Request) {
  const { masaId } = await req.json();
  if (typeof masaId !== 'number') {
    return NextResponse.json({ error: 'masaId gerekli' }, { status: 400 });
  }

  const sonuc = await db.$transaction((tx) => masaAdisyonuAc(tx, masaId));

  if (sonuc.yeni) await tetikle(SALON_KANAL, OLAY_MASA, { masaId });
  return NextResponse.json({ adisyonId: sonuc.id });
}
