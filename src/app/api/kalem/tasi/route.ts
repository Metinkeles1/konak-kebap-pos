import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { kalemleriAyir, secimOku } from '@/lib/kalem-secim';
import { masaAdisyonuAc } from '@/lib/masa-adisyon';
import { toplamYenidenHesapla } from '@/lib/hesap';
import { tetikle } from '@/lib/pusher-server';
import { OLAY_MASA, SALON_KANAL } from '@/lib/realtime';

// Kalem taşıma (parçalı): seçili kalemler başka masanın adisyonuna geçer.
// Adet bazlı: "4× Adana"dan 1'i seçildiyse satır 3+1 bölünür, yalnız 1'i taşınır.
// Hedefte açık adisyon yoksa açılır. Kaynakta kalem kalmazsa kapanır.
// Gövde: { secim: [{id, adet}], hedefMasaId } (eski: kalemIds).
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const secim = body ? secimOku(body) : null;
  const hedefMasaId = body?.hedefMasaId;
  if (!secim || typeof hedefMasaId !== 'number') {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }

  let sonuc;
  try {
    sonuc = await db.$transaction(async (tx) => {
      const mevcut = await tx.adisyonKalem.findMany({
        where: { id: { in: secim.map((s) => s.id) } },
        select: { adisyonId: true },
      });
      if (mevcut.length === 0) throw new Error('Kalem bulunamadı');
      const kaynakAdisyonIds = [...new Set(mevcut.map((k) => k.adisyonId))];
  
      // Hedef açık adisyon (yoksa aç) — ilk-ürün eklemesiyle AYNI masa kilidi →
      // aynı masada eşzamanlı "ilk ürün" + "kalem taşı" iki açık adisyon oluşturamaz.
      // Bölmeden ÖNCE: hedef kaynakla aynıysa hiçbir satıra dokunulmadan reddedilir.
      const hedef = await masaAdisyonuAc(tx, hedefMasaId);
      if (kaynakAdisyonIds.includes(hedef.id)) {
        throw new Error('Kalemler zaten bu masada');
      }
  
      const ayrilan = await kalemleriAyir(tx, secim);
      await tx.adisyonKalem.updateMany({
        where: { id: { in: ayrilan.map((a) => a.id) } },
        data: { adisyonId: hedef.id },
      });
      await toplamYenidenHesapla(tx, hedef.id);
  
      const etkilenenMasalar = new Set<number>([hedefMasaId]);
      for (const kid of kaynakAdisyonIds) {
        await toplamYenidenHesapla(tx, kid);
        const kalanKalem = await tx.adisyonKalem.count({ where: { adisyonId: kid } });
        const kadisyon = await tx.adisyon.findUnique({
          where: { id: kid },
          select: { masaId: true },
        });
        if (kadisyon) {
          if (kadisyon.masaId != null) etkilenenMasalar.add(kadisyon.masaId);
          if (kalanKalem === 0) {
            await tx.adisyon.update({
              where: { id: kid },
              data: { durum: 'kapali', kapanis: new Date() },
            });
            // Gel-al kaynak adisyonunda (masaId null) boşaltılacak masa yok.
            if (kadisyon.masaId != null) {
              await tx.masa.update({
                where: { id: kadisyon.masaId },
                data: { durum: 'bos' },
              });
            }
          }
        }
      }
      return { hedefMasaId, etkilenenMasalar: [...etkilenenMasalar] };
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Taşınamadı' },
      { status: 409 }
    );
  }

  await Promise.all(
    sonuc.etkilenenMasalar.map((masaId) =>
      tetikle(SALON_KANAL, OLAY_MASA, { masaId })
    )
  );
  return NextResponse.json({ ok: true, hedefMasaId: sonuc.hedefMasaId });
}
