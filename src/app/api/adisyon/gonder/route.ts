import { after, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { getMenu } from '@/lib/menu';
import { kalemDetayi } from '@/lib/adisyon';
import { masaAdisyonuAc } from '@/lib/masa-adisyon';
import { toplamYenidenHesapla } from '@/lib/hesap';
import { fisIstasyonlariTaze } from '@/lib/paket-fis';
import {
  fisHazirla,
  fisIlet,
  taslakGirdisi,
  taslakKalemleriYaz,
  type FisHazirlik,
  type TaslakGirdi,
  type Yazdirma,
} from '@/lib/gonder';
import { menuBirimFiyat, setMenuBul } from '@/lib/set-menu';
import { getSetMenuler } from '@/lib/set-menu-db';
import { olcumBaslat } from '@/lib/olcum';
import { tetikle } from '@/lib/pusher-server';
import { SALON_KANAL, OLAY_MASA, MUTFAK_KANAL, OLAY_MUTFAK } from '@/lib/realtime';

// GÖNDER — garsonun taslak sepetini TEK istekte kaydeder; istenirse fişi basar.
//
// Gövde: { anahtar, masaId? | adisyonId?, kalemler: TaslakGirdi[], fis: boolean }
//  · fis: true  → basılmamış ürünler istasyon yazıcısına gider (fiş butonu).
//         false → YALNIZ kayıt (Kaydet, çıkış, ödeme öncesi). Ürünler "basılmadı"
//                 kalır, garson fiş butonuna basınca çıkar.
//         yok   → deploy öncesi açık kalmış eski sekme: ayrı fiş butonu olmadığı
//                 için eskisi gibi basar (sayfa yenilenince düzelir).
//  · anahtar: istemcinin bu gönderim için ürettiği UUID. Ağ koparsa istemci AYNI
//    anahtarla tekrar dener; anahtar Gonderim tablosunda varsa kalemler ikinci
//    kez yazılmaz (çift ürün/çift fiş yok), yalnız basılmamış fiş yeniden denenir.
//  · masaId: masa siparişi — açık adisyon yoksa AYNI transaction'da açılır.
//  · adisyonId: gel-al siparişi (masasız).
//  · kalemler boş olabilir: yalnız basılmamış farkları (ör. adedi artırılmış
//    eski satır) yazıcıya yollar.
//
// Kaydetme yazıcıya BAĞLI DEĞİLDİR: paket sistemine ulaşılamazsa ürünler yine
// kaydolur, cevap `yazdirma.durum = 'hata'` döner ve ürünler "basılmadı" kalır.

class IstekHatasi extends Error {
  constructor(
    readonly status: number,
    mesaj: string
  ) {
    super(mesaj);
  }
}

const ESKI_GONDERIM_MS = 2 * 24 * 60 * 60_000;

export async function POST(req: Request) {
  const olcum = olcumBaslat('POST /api/adisyon/gonder');
  const govde = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const anahtar = govde?.anahtar;
  const masaId = typeof govde?.masaId === 'number' ? govde.masaId : null;
  const gelenAdisyonId = typeof govde?.adisyonId === 'number' ? govde.adisyonId : null;
  const hamKalemler = Array.isArray(govde?.kalemler) ? govde.kalemler : null;

  if (
    typeof anahtar !== 'string' ||
    anahtar.length < 8 ||
    anahtar.length > 100 ||
    (masaId === null && gelenAdisyonId === null) ||
    !hamKalemler ||
    hamKalemler.length > 300
  ) {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }
  const fisIste = govde?.fis !== false;
  const kalemler: TaslakGirdi[] = [];
  for (const x of hamKalemler) {
    const k = taslakGirdisi(x);
    if (!k) return NextResponse.json({ error: 'geçersiz ürün satırı' }, { status: 400 });
    kalemler.push(k);
  }

  // Menü (cache'li) + fiş istasyonları (taze; Ayarlar'daki son değişiklik geçerli).
  // İstasyon listesi alınamazsa KAYIT yine yapılır, yalnız fiş basılamaz.
  // Fiş istenmediyse paket sistemine hiç gidilmez.
  const [menu, setMenuler, istasyonlar] = await Promise.all([
    getMenu(),
    kalemler.some((k) => k.menuIcerik) ? getSetMenuler() : [],
    fisIste
      ? fisIstasyonlariTaze().catch((e: Error) => {
          console.error('[adisyon/gonder] istasyonlar alınamadı:', e.message);
          return null;
        })
      : [],
  ]);
  const fiyatMap = new Map(menu.map((u) => [u.id, u.price]));
  const katMap = new Map(menu.map((u) => [u.id, u.category]));
  // Set menüde fiyat güncel tanım + seçilen içerikten hesaplanır; tanım bu arada
  // değiştiyse/silindiyse garsonun ekranda gördüğü fiyat geçerlidir.
  const guncelFiyat = (k: TaslakGirdi): number | undefined => {
    if (!k.menuIcerik) return fiyatMap.get(k.urunId);
    const tanim = setMenuBul(setMenuler, k.urunId);
    return tanim
      ? (menuBirimFiyat(tanim, k.menuIcerik, (id) => fiyatMap.get(id)) ?? undefined)
      : undefined;
  };
  olcum.adim('hazirlik');

  type Sonuc = {
    adisyonId: number | null;
    masaId: number | null;
    yazildi: boolean; // bu istek kalem yazdı mı (tekrar denemede false)
    fis: FisHazirlik | null;
  };

  const calistir = () =>
    db.$transaction(
      async (tx): Promise<Sonuc> => {
        const onceki = await tx.gonderim.findUnique({ where: { anahtar } });

        // Hedef adisyon. Tekrar denemede kayıttaki adisyon; yoksa çözülür.
        let adisyonId: number | null = onceki?.adisyonId ?? null;
        if (adisyonId === null) {
          if (masaId !== null) {
            if (kalemler.length > 0) {
              adisyonId = (await masaAdisyonuAc(tx, masaId)).id;
            } else {
              // Yalnız fiş isteği: boş masada adisyon AÇMA.
              const acik = await tx.adisyon.findFirst({
                where: { masaId, durum: 'acik' },
                select: { id: true },
              });
              adisyonId = acik?.id ?? null;
            }
          } else {
            const a = await tx.adisyon.findUnique({
              where: { id: gelenAdisyonId! },
              select: { durum: true },
            });
            if (!a) throw new IstekHatasi(404, 'Sipariş bulunamadı');
            // Kapanmış gel-al'a ürün eklenmez (fişi yine basılabilir).
            if (a.durum !== 'acik' && kalemler.length > 0) {
              throw new IstekHatasi(409, 'Bu paket siparişi kapanmış — ürünler eklenemedi.');
            }
            adisyonId = gelenAdisyonId;
          }
        }
        if (adisyonId === null) return { adisyonId: null, masaId, yazildi: false, fis: null };

        let yazildi = false;
        if (!onceki && kalemler.length > 0) {
          // Önce anahtar: aynı anahtarla eşzamanlı ikinci istek burada bekler ve
          // unique çakışması alır (kalem yazmadan) → aşağıda tekrar denenir.
          await tx.gonderim.create({ data: { anahtar, adisyonId } });
          await taslakKalemleriYaz(tx, adisyonId, kalemler, guncelFiyat);
          await toplamYenidenHesapla(tx, adisyonId);
          yazildi = true;
        }

        const fis =
          fisIste && istasyonlar && istasyonlar.length > 0
            ? await fisHazirla(tx, adisyonId, istasyonlar, katMap)
            : null;
        const a = await tx.adisyon.findUnique({
          where: { id: adisyonId },
          select: { masaId: true },
        });
        return { adisyonId, masaId: a?.masaId ?? masaId, yazildi, fis };
      },
      { timeout: 20_000 }
    );

  let sonuc: Sonuc;
  try {
    try {
      sonuc = await calistir();
    } catch (e) {
      // Aynı anahtarla iki istek AYNI ANDA geldi: ikincisi unique çakışması alır.
      // Tekrar çalıştır → bu kez Gonderim kaydını görür, kalem yazmaz.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        sonuc = await calistir();
      } else throw e;
    }
  } catch (e) {
    if (e instanceof IstekHatasi) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    console.error('[adisyon/gonder]', e);
    return NextResponse.json({ error: 'Sipariş kaydedilemedi' }, { status: 500 });
  }
  olcum.adim('db');

  // Fiş iletimi (kayıt kesinleşti; yazıcı hatası kaydı geri almaz).
  let yazdirma: Yazdirma;
  if (!fisIste) {
    yazdirma = { durum: 'bos' };
  } else if (istasyonlar === null) {
    yazdirma = {
      durum: 'hata',
      hata: 'Yazıcı sistemine ulaşılamadı — ürünler kaydedildi, fiş butonuna tekrar bas.',
    };
  } else if (istasyonlar.length === 0) {
    yazdirma = { durum: 'yok' };
  } else {
    yazdirma = sonuc.fis ? await fisIlet(sonuc.fis) : { durum: 'bos' };
  }
  olcum.adim('fis');

  // Tek yayın: salon + mutfak ekranı (ürün başına değil, gönderim başına).
  if (sonuc.yazildi) {
    await tetikle(SALON_KANAL, OLAY_MASA, { masaId: sonuc.masaId });
    await tetikle(MUTFAK_KANAL, OLAY_MUTFAK, {});
  }
  // Eski idempotency kayıtlarını temizle (cevabı bekletmez).
  after(() =>
    db.gonderim
      .deleteMany({ where: { olusturma: { lt: new Date(Date.now() - ESKI_GONDERIM_MS) } } })
      .then(() => undefined)
  );

  // Adisyonun güncel kalemleri: istemci sepetini bununla eşitler (refresh yok).
  const guncel =
    sonuc.adisyonId === null
      ? []
      : await db.adisyonKalem.findMany({
          where: { adisyonId: sonuc.adisyonId },
          orderBy: { id: 'asc' },
        });
  olcum.logla();
  return NextResponse.json(
    {
      ok: true,
      adisyonId: sonuc.adisyonId,
      kalemler: guncel.map(kalemDetayi),
      yazdirma,
    },
    { headers: { 'Server-Timing': olcum.baslik() } }
  );
}
