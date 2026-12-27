import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { tetikle } from '@/lib/pusher-server';
import { OLAY_MASA, SALON_KANAL } from '@/lib/realtime';

// Düzenle modu: bölgeyi (örn. "Arka Bahçe") krokiden kaldırır ya da geri getirir.
// Hiçbir satır silinmez; masalar, hesap geçmişi ve raporlar aynen durur.
// Gövde: { id, kaldir: true | false }
export async function POST(req: Request) {
  const govde = await req.json().catch(() => null);
  const id = govde?.id;
  const kaldir = govde?.kaldir;
  if (!Number.isInteger(id) || typeof kaldir !== 'boolean') {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }

  const bolge = await db.bolge.findUnique({ where: { id }, select: { id: true } });
  if (!bolge) return NextResponse.json({ error: 'Bölge bulunamadı.' }, { status: 404 });

  if (kaldir) {
    const [acikMasalar, digerBolge] = await Promise.all([
      db.masa.findMany({
        where: { bolgeId: id, adisyonlar: { some: { durum: 'acik' } } },
        select: { ad: true },
      }),
      db.bolge.count({ where: { id: { not: id }, silindi: false } }),
    ]);
    if (acikMasalar.length > 0) {
      const adlar = acikMasalar.map((m) => m.ad).join(', ');
      return NextResponse.json(
        { error: `Bu bölgede açık hesap var (${adlar}). Önce hesabı kapat ya da başka masaya taşı.` },
        { status: 409 }
      );
    }
    if (digerBolge === 0) {
      return NextResponse.json({ error: 'Son kalan bölge kaldırılamaz.' }, { status: 409 });
    }
  }

  await db.bolge.update({ where: { id }, data: { silindi: kaldir } });
  await tetikle(SALON_KANAL, OLAY_MASA, {});
  return NextResponse.json({ ok: true });
}
