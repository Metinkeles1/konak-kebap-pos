// Kalem SEÇİMİ (adet bazlı): "4× Adana"nın yalnız 1'ini öde / taşı.
// Aynı ürüne dokunmak satırın adedini artırdığından (taslak.ts, gonder.ts) bir
// satır birden çok porsiyonu temsil eder. Seçilen adet satırın adedinden azsa
// satır işlem ANINDA ikiye bölünür: kalan adet eski satırda kalır, seçilen adet
// aynı özelliklerle yeni satıra geçer. İşlem (ödeme/taşıma) yeni satıra uygulanır
// → tahsilat bağı (tahsilatId), geri alma, geçmiş, rapor, fiş değişmeden çalışır.

import { Prisma } from '@prisma/client';

export type KalemSecimi = { id: number; adet: number };

// İstek gövdesinden seçimi doğrular. Yeni biçim: secim [{id, adet}].
// Eski biçim (kalemIds: number[]) = satırların TAMAMI — deploy anında açık kalmış
// eski sayfalar bozulmasın diye kabul edilir (adet: 0 = "tamamı" işareti).
export function secimOku(body: unknown): KalemSecimi[] | null {
  const b = body as { secim?: unknown; kalemIds?: unknown };
  if (Array.isArray(b.secim)) {
    const ok = b.secim.every(
      (s) =>
        s != null &&
        typeof s === 'object' &&
        Number.isInteger((s as KalemSecimi).id) &&
        Number.isInteger((s as KalemSecimi).adet) &&
        (s as KalemSecimi).adet >= 1
    );
    if (!ok || b.secim.length === 0) return null;
    const secim = b.secim as KalemSecimi[];
    // Aynı satır iki kez gelirse geçersiz (adetler toplanıp satırı aşabilir).
    if (new Set(secim.map((s) => s.id)).size !== secim.length) return null;
    return secim.map((s) => ({ id: s.id, adet: s.adet }));
  }
  if (Array.isArray(b.kalemIds)) {
    if (b.kalemIds.length === 0 || !b.kalemIds.every((id) => Number.isInteger(id))) return null;
    return [...new Set(b.kalemIds as number[])].map((id) => ({ id, adet: 0 }));
  }
  return null;
}

export type AyrilanKalem = { id: number; kaynakId: number; adisyonId: number };

// Seçimi uygular: her satır için tam adet seçildiyse satırın kendisi, azsa
// bölünüp oluşan YENİ satır döner. `where` ek koşuldur (örn. adisyon, açık,
// ikramsız). Seçilen satırlardan biri koşulu sağlamıyorsa (başka cihaz ödedi,
// sildi, taşıdı) HİÇBİR şey yapılmaz, hata atılır: ekranın gösterdiği seçimle
// sunucunun işlediği asla ayrışmaz (yarım ödeme olmaz).
// Eşzamanlılık: bölme koşullu updateMany ile (adet değişmediyse) yapılır; iki
// cihaz aynı satırı aynı anda bölerse biri "Hesap değişti" hatası alır.
export async function kalemleriAyir(
  tx: Prisma.TransactionClient,
  secim: KalemSecimi[],
  where: Prisma.AdisyonKalemWhereInput = {}
): Promise<AyrilanKalem[]> {
  const satirlar = await tx.adisyonKalem.findMany({
    where: { ...where, id: { in: secim.map((s) => s.id) } },
    orderBy: { id: 'asc' },
  });
  if (satirlar.length !== secim.length) {
    throw new Error('Seçili ürünlerden biri başka bir cihazda değişti — ekranı yenile');
  }
  const istenen = new Map(secim.map((s) => [s.id, s.adet]));

  const sonuc: AyrilanKalem[] = [];
  for (const k of satirlar) {
    const adet = istenen.get(k.id) || k.adet; // 0 = tamamı (eski istek biçimi)
    if (adet > k.adet) throw new Error('Seçilen adet hesaptakinden fazla — ekranı yenile');
    if (adet === k.adet) {
      sonuc.push({ id: k.id, kaynakId: k.id, adisyonId: k.adisyonId });
      continue;
    }

    // Fişli istasyona basılmış adet (gonderilenAdet) iki satıra paylaştırılır;
    // toplam korunur → sonradan azaltma/silmede iptal fişi doğru adedi basar.
    // null = özellik öncesi kayıt (tamamı basılmış) → iki parça da null kalır.
    const g = k.gonderilenAdet;
    const yeniG = g === null ? null : Math.min(g, adet);
    const kalanG = g === null ? null : g - (yeniG ?? 0);

    const { count } = await tx.adisyonKalem.updateMany({
      where: { id: k.id, adet: k.adet },
      data: { adet: k.adet - adet, gonderilenAdet: kalanG },
    });
    if (count !== 1) throw new Error('Hesap başka bir cihazda değişti — ekranı yenile');

    // Satırın kopyası (zaman dahil: mutfak ekranında "ek sipariş" sayılmasın,
    // istasyon süresi aynı yerden işlesin). Tahsilat bağı da kopyalanır: ödenmiş
    // satır bölünürse iki parça da aynı tahsilata ait kalır (geri alma ikisini açar).
    const yeni = await tx.adisyonKalem.create({
      data: {
        adisyonId: k.adisyonId,
        urunId: k.urunId,
        urunAd: k.urunAd,
        birimFiyat: k.birimFiyat, // kilitli satır fiyatı korunur
        adet,
        porsiyon: k.porsiyon,
        yarim: k.yarim,
        ikram: k.ikram,
        durum: k.durum,
        kaynakMasa: k.kaynakMasa,
        not: k.not,
        menuIcerik: k.menuIcerik ?? Prisma.DbNull,
        zaman: k.zaman,
        mutfakDurum: k.mutfakDurum,
        hazirZaman: k.hazirZaman,
        gonderilenAdet: yeniG,
        tahsilatId: k.tahsilatId,
      },
      select: { id: true },
    });
    sonuc.push({ id: yeni.id, kaynakId: k.id, adisyonId: k.adisyonId });
  }
  return sonuc;
}
