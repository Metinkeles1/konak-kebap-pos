import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { kapatKontrol } from '@/lib/hesap';
import { kalemleriAyir, secimOku } from '@/lib/kalem-secim';
import { gecerliArac, gecerliYemekKarti } from '@/lib/odeme';
import { tetikle } from '@/lib/pusher-server';
import { OLAY_ADISYON_KAPANDI, OLAY_MASA, SALON_KANAL } from '@/lib/realtime';

// Kalem bazlı bölme ("kim ne yediyse"): seçili kalemler 'odendi' işaretlenir, KALAN düşer.
// Adet bazlı: "4× Adana"dan 1'i seçildiyse satır 3+1 bölünür, yalnız 1'i ödenir.
// Gövde: { adisyonId, secim: [{id, adet}], arac, aracDetay } (eski: kalemIds).
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const secim = body ? secimOku(body) : null;
  const { adisyonId, arac, aracDetay } = body ?? {};
  if (typeof adisyonId !== 'number' || !secim) {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }
  const gArac = gecerliArac(arac);
  const ykDetay = gArac === 'yemek' ? gecerliYemekKarti(aracDetay) : null;

  let sonuc;
  try {
    sonuc = await db.$transaction(async (tx) => {
      // ikram=false: ücretsiz kalemler tahsilata girmez
      const ayrilan = await kalemleriAyir(tx, secim, { adisyonId, durum: 'acik', ikram: false });
      if (ayrilan.length === 0) throw new Error('Seçili açık kalem yok');
      const ids = ayrilan.map((a) => a.id);

      const kalemler = await tx.adisyonKalem.findMany({
        where: { id: { in: ids } },
        select: { birimFiyat: true, adet: true },
      });
      const tutar = kalemler.reduce((s, k) => s + Number(k.birimFiyat) * k.adet, 0);
      const adetToplam = kalemler.reduce((s, k) => s + k.adet, 0);

      // Önce tahsilatı oluştur, sonra ödenen kalemleri ona BAĞLA (tahsilatId).
      // Böylece bu tahsilat geri alınınca tam olarak bu kalemler "acik"a döner.
      const tahsilat = await tx.tahsilat.create({
        data: {
          adisyonId,
          tutar,
          yontem: 'kalem',
          arac: gArac,
          aracDetay: ykDetay,
          detay: `${adetToplam} ürün`,
        },
        select: { id: true },
      });
      // Koşullu: başka cihaz aynı satırı az önce ödediyse çift tahsilat olmasın.
      const { count } = await tx.adisyonKalem.updateMany({
        where: { id: { in: ids }, durum: 'acik' },
        data: { durum: 'odendi', tahsilatId: tahsilat.id },
      });
      if (count !== ids.length) throw new Error('Hesap başka bir cihazda değişti — ekranı yenile');

      const k = await kapatKontrol(tx, adisyonId);
      // İstemci optimistik böldüğü satırların gerçek id'lerini öğrensin.
      const bolunen = ayrilan
        .filter((a) => a.id !== a.kaynakId)
        .map((a) => ({ kaynakId: a.kaynakId, id: a.id }));
      return { ...k, bolunen };
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Ödeme alınamadı' },
      { status: 409 }
    );
  }

  await tetikle(
    SALON_KANAL,
    sonuc.kapandi ? OLAY_ADISYON_KAPANDI : OLAY_MASA,
    { masaId: sonuc.masaId }
  );
  return NextResponse.json({ kapandi: sonuc.kapandi, bolunen: sonuc.bolunen });
}
