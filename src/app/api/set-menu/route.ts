import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { tanimOku } from '@/lib/set-menu';
import { getSetMenulerTaze, SET_MENU_CACHE_ETIKET } from '@/lib/set-menu-db';

// Set menü yönetimi (/adisyon/menuler). Her işlem güncel listeyi döndürür.
//   POST   { id?, ...tanım }   → ekle / güncelle
//   PATCH  { id, aktif }       → satışa aç / kapat
//   PATCH  { sira: number[] }  → sipariş ekranındaki sıra (menü id'leri)
//   DELETE { id }              → sil (geçmiş hesaplar bozulmaz: satır kopya tutar)

async function cevap() {
  // expire: 0 → bayat veri sunulmaz; yeni fiyat bir sonraki masa açılışında geçerli.
  revalidateTag(SET_MENU_CACHE_ETIKET, { expire: 0 });
  return NextResponse.json({ ok: true, menuler: await getSetMenulerTaze() });
}

function hataCevabi(e: unknown) {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
    return NextResponse.json({ error: 'Menü bulunamadı — silinmiş olabilir.' }, { status: 404 });
  }
  console.error('[set-menu]', e);
  return NextResponse.json({ error: 'Menü kaydedilemedi' }, { status: 500 });
}

const gecersiz = () => NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });

export async function POST(req: Request) {
  const govde = await req.json().catch(() => null);
  const sonuc = tanimOku(govde);
  if ('hata' in sonuc) return NextResponse.json({ error: sonuc.hata }, { status: 400 });
  const { bolumler, ...alanlar } = sonuc.tanim;
  const data = { ...alanlar, bolumler: bolumler as unknown as Prisma.InputJsonValue };
  try {
    if (Number.isInteger(govde.id)) {
      await db.setMenu.update({ where: { id: govde.id }, data });
    } else {
      const son = await db.setMenu.aggregate({ _max: { sira: true } });
      await db.setMenu.create({ data: { ...data, sira: (son._max.sira ?? 0) + 1 } });
    }
    return await cevap();
  } catch (e) {
    return hataCevabi(e);
  }
}

export async function PATCH(req: Request) {
  const govde = await req.json().catch(() => null);
  try {
    if (Array.isArray(govde?.sira) && govde.sira.every(Number.isInteger)) {
      await db.$transaction(
        (govde.sira as number[]).map((id, i) =>
          db.setMenu.updateMany({ where: { id }, data: { sira: i + 1 } })
        )
      );
    } else if (Number.isInteger(govde?.id) && typeof govde.aktif === 'boolean') {
      await db.setMenu.update({ where: { id: govde.id }, data: { aktif: govde.aktif } });
    } else return gecersiz();
    return await cevap();
  } catch (e) {
    return hataCevabi(e);
  }
}

export async function DELETE(req: Request) {
  const govde = await req.json().catch(() => null);
  if (!Number.isInteger(govde?.id)) return gecersiz();
  try {
    await db.setMenu.deleteMany({ where: { id: govde.id } });
    return await cevap();
  } catch (e) {
    return hataCevabi(e);
  }
}
