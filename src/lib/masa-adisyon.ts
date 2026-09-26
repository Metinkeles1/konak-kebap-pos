import type { Prisma } from '@prisma/client';

// Masanın AÇIK adisyonunu döndürür; yoksa açar (idempotent). /api/kalem (ilk
// ürün), /api/kalem/tasi ve /api/adisyon/ac (geriye uyum) kullanır. Transaction içinde
// çağrılmalı: masa bazlı advisory kilit (anahtar = masaId, pozitif) COMMIT'e dek
// tutulur → eşzamanlı "aç" / "ilk ürün" / "kalem taşı" istekleri aynı masada İKİ
// açık adisyon oluşturamaz ("findFirst + create" yarışı kapanır). Gel-al negatif
// anahtar kullanır → çakışmaz.
export async function masaAdisyonuAc(
  tx: Prisma.TransactionClient,
  masaId: number
): Promise<{ id: number; yeni: boolean }> {
  // ($executeRaw: void sonucu deserialize edilmez.)
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${masaId}::bigint)`;
  const acik = await tx.adisyon.findFirst({
    where: { masaId, durum: 'acik' },
    select: { id: true },
  });
  if (acik) return { id: acik.id, yeni: false };

  const a = await tx.adisyon.create({ data: { masaId }, select: { id: true } });
  await tx.masa.update({ where: { id: masaId }, data: { durum: 'dolu' } });
  return { id: a.id, yeni: true };
}
