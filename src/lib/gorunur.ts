// Krokiden kaldırılan (silindi) masa/bölgelerin görünürlük kuralı — TEK KAYNAK.
//
// Kaldırılan yerde AÇIK HESAP varsa yine görünür: başka bir tablet o an sipariş
// girmiş ya da geçmişten tahsilat geri alınıp hesap yeniden açılmış olabilir.
// Gizlense ödenmemiş hesap ortadan kaybolurdu. Hesap kapanınca kendiliğinden gizlenir.

import type { Prisma } from '@prisma/client';

const ACIK_HESAPLI = { adisyonlar: { some: { durum: 'acik' } } } satisfies Prisma.MasaWhereInput;

export const GORUNUR_MASA = {
  OR: [{ silindi: false, bolge: { silindi: false } }, ACIK_HESAPLI],
} satisfies Prisma.MasaWhereInput;

export const GORUNUR_BOLGE = {
  OR: [{ silindi: false }, { masalar: { some: ACIK_HESAPLI } }],
} satisfies Prisma.BolgeWhereInput;
