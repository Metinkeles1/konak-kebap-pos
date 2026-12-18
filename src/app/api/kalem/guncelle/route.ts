import { after, NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { getMenu } from '@/lib/menu';
import { fisParcalari } from '@/lib/gonder';
import { duzenlemeBasimKarari, istasyonBul } from '@/lib/mutfak';
import {
  bekleyenFisleriIlet,
  fisBasligi,
  fisIstasyonlari,
  fisKalemi,
  type FisGovdesi,
  type IstasyonFisi,
} from '@/lib/paket-fis';
import { istektenPorsiyon, kayittanPorsiyon, porsiyonFiyat, yarimMi } from '@/lib/porsiyon';
import { icerikOku, mutfakParcalari, parcaFarki, type KalemParcasi } from '@/lib/set-menu';
import { kapatKontrol, toplamYenidenHesapla } from '@/lib/hesap';
import { tetikle } from '@/lib/pusher-server';
import {
  OLAY_ADISYON_KAPANDI,
  OLAY_MASA,
  SALON_KANAL,
  MUTFAK_KANAL,
  OLAY_MUTFAK,
  OLAY_MUTFAK_IPTAL,
} from '@/lib/realtime';

// Mevcut kalemi güncelle (adet / porsiyon / ikram / not) veya sil.
// Porsiyon fiyatı çarpar (birimFiyat tam porsiyon fiyatı gelir), ikram = toplama 0
// (SETUP §8). Tekrar dokununca
// adet artırmak için de kullanılır. Silinen kalem Iptal olarak kaydedilir (denetim).
// Toplam/indirim yeniden hesaplanır; KALAN<=0 olursa adisyon kapanır (kapatKontrol).
//
// FİŞ BASAN İSTASYON (paket sistemi → Ayarlar → İstasyonlar, örn. Fırın):
// basılmış (gonderilenAdet) bir kalem silinir/azaltılırsa fark kadar İPTAL
// fişi; notu/porsiyonu değişirse eski→yeni DEĞİŞİKLİK fişi ANINDA basılır
// (fırıncı boşuna yapmasın). Set menü satırında parçalar istasyonlarına ayrılır;
// yalnız içeriği değişen istasyona fiş çıkar. Henüz gönderilmemiş adet için fiş çıkmaz — zaten
// basılmadı. Fiş, kalem güncellemesiyle aynı transaction'da giden kutusuna
// (FisGiden) yazılır ve yanıttan sonra paket sistemine iletilir (bkz. paket-fis.ts).
export async function POST(req: Request) {
  const govde = await req.json();
  const { kalemId, sil, birimFiyat, adet, ikram, not } = govde;
  // İptal sebebi — isteğe bağlı (garson ekranı artık sormuyor; gelirse kaydedilir).
  const sebep =
    typeof govde.sebep === 'string' && govde.sebep.trim() ? govde.sebep.trim().slice(0, 100) : null;

  if (typeof kalemId !== 'number') {
    return NextResponse.json({ error: 'geçersiz veri' }, { status: 400 });
  }
  // İkisi de cache'li. istasyonlar null = paket sistemine şu an ulaşılamıyor →
  // fiş kararı verilmez (gonderilenAdet'e dokunulmaz), düzenleme yine kaydolur.
  const [menu, istasyonlar] = await Promise.all([getMenu(), fisIstasyonlari()]);
  const katMap = new Map(menu.map((u) => [u.id, u.category]));

  const sonuc = await db.$transaction(async (tx) => {
    const kalem = await tx.adisyonKalem.findUnique({
      where: { id: kalemId },
      select: {
        adisyonId: true,
        durum: true,
        urunId: true,
        urunAd: true,
        birimFiyat: true,
        adet: true,
        ikram: true,
        porsiyon: true,
        yarim: true,
        not: true,
        kaynakMasa: true,
        gonderilenAdet: true,
        menuIcerik: true,
        adisyon: { select: { tip: true, masa: { select: { ad: true } }, etiket: true } },
      },
    });
    if (!kalem) throw new Error('Kalem bulunamadı');
    if (kalem.durum !== 'acik') throw new Error('Ödenmiş kalem değiştirilemez');
    const adisyonId = kalem.adisyonId;

    const adetN = Number(adet) > 0 ? Number(adet) : 1;
    // Set menü satırının içeriği (yeni içerik gelmezse eskisi korunur).
    const eskiIcerik = icerikOku(kalem.menuIcerik);
    const yeniIcerik = eskiIcerik && (icerikOku(govde.menuIcerik) ?? eskiIcerik);

    const yeniPorsiyon = eskiIcerik ? 1 : istektenPorsiyon(govde);
    const yeniNot = typeof not === 'string' && not.trim() ? not.trim() : null;
    const eskiPorsiyon = kayittanPorsiyon(kalem);
    const eskiSatir = { ...kalem, porsiyon: eskiPorsiyon, menuIcerik: eskiIcerik };
    const yeniSatir = { ...kalem, porsiyon: yeniPorsiyon, not: yeniNot, menuIcerik: yeniIcerik };

    // Mutfak iptal/azaltma uyarısı (istasyon ayrımı tx dışında): silinen/azalan
    // satırın parçaları ya da set menüden çıkan/değişen ürünler.
    const uyari: { tur: 'iptal' | 'azalt'; parcalar: KalemParcasi[]; carpan: number } = sil
      ? { tur: 'iptal', parcalar: mutfakParcalari(eskiSatir), carpan: kalem.adet }
      : kalem.adet > adetN
        ? { tur: 'azalt', parcalar: mutfakParcalari(eskiSatir), carpan: kalem.adet - adetN }
        : {
            tur: 'iptal',
            parcalar: eskiIcerik
              ? mutfakParcalari(eskiSatir).filter(
                  (p) =>
                    !mutfakParcalari(yeniSatir).some(
                      (y) => y.urunId === p.urunId && y.porsiyon === p.porsiyon && y.adet === p.adet
                    )
                )
              : [],
            carpan: kalem.adet,
          };
    const masaAd = kalem.adisyon.masa?.ad ?? kalem.adisyon.etiket ?? 'Gel-Al';

    // --- Fiş basan istasyon: basılmış adet değiştiyse İPTAL / DEĞİŞİKLİK fişi ---
    const eskiFisli = istasyonlar ? fisParcalari(eskiSatir, istasyonlar, katMap) : [];
    const yeniFisli =
      istasyonlar && !sil ? fisParcalari({ ...yeniSatir, yarim: false }, istasyonlar, katMap) : [];
    // Güncellemede yazılacak gonderilenAdet (fiş basmayan istasyonda dokunulmaz).
    let yeniBasilmis: number | undefined;
    let fisVar = false;
    if (eskiFisli.length > 0 || yeniFisli.length > 0) {
      const karar = duzenlemeBasimKarari(eskiSatir, sil ? null : { ...yeniSatir, adet: adetN });
      yeniBasilmis = karar.gonderilenAdet;
      const satirlar = (parcalar: KalemParcasi[], n: number) =>
        parcalar.map((p) => fisKalemi({ ...p, kaynakMasa: kalem.kaynakMasa, adet: n * p.adet }));
      const fisler: IstasyonFisi[] = [];
      const istIdler = new Set([...eskiFisli, ...yeniFisli].map((x) => x.ist.id));
      for (const istasyonId of karar.fis ? istIdler : []) {
        const eski = eskiFisli.filter((x) => x.ist.id === istasyonId).map((x) => x.parca);
        const yeni = yeniFisli.filter((x) => x.ist.id === istasyonId).map((x) => x.parca);
        if (karar.fis?.tur === 'iptal') {
          if (eski.length) {
            fisler.push({ istasyonId, tur: 'iptal', kalemler: satirlar(eski, karar.fis.adet) });
          }
          continue;
        }
        // DEĞİŞİKLİK: adet de değiştiyse istasyonun tüm parçaları, yoksa yalnız farklı olanlar.
        const basilmis = kalem.gonderilenAdet ?? kalem.adet;
        const ayniAdet = basilmis === karar.gonderilenAdet;
        const giden = ayniAdet ? parcaFarki(eski, yeni) : eski;
        const gelen = ayniAdet ? parcaFarki(yeni, eski) : yeni;
        if (giden.length && gelen.length) {
          fisler.push({
            istasyonId,
            tur: 'degisiklik',
            kalemler: satirlar(giden, basilmis),
            yeni: satirlar(gelen, karar.gonderilenAdet),
          });
        } else if (giden.length) {
          fisler.push({ istasyonId, tur: 'iptal', kalemler: satirlar(giden, basilmis) });
        } else if (gelen.length) {
          fisler.push({ istasyonId, tur: 'ek', kalemler: satirlar(gelen, karar.gonderilenAdet) });
        }
      }
      if (fisler.length) {
        const fg: FisGovdesi = {
          ...fisBasligi(kalem.adisyon),
          zaman: new Date().toISOString(),
          fisler,
        };
        await tx.fisGiden.create({
          data: {
            govde: fg as unknown as Prisma.InputJsonValue,
            ozet: `${fg.masa} · ${fisler.map((f) => f.tur).join('+')} ${kalem.urunAd}`,
          },
        });
        fisVar = true;
      }
    }

    if (sil) {
      // İptal izi: ikramsa tutar 0, değilse birimFiyat*adet
      await tx.iptal.create({
        data: {
          adisyonId,
          urunAd: kalem.urunAd,
          adet: kalem.adet,
          tutar: kalem.ikram ? 0 : Number(kalem.birimFiyat) * kalem.adet,
          sebep,
        },
      });
      await tx.adisyonKalem.delete({ where: { id: kalemId } });
    } else {
      if (typeof birimFiyat !== 'number') {
        throw new Error('geçersiz fiyat');
      }
      const p = yeniPorsiyon;
      const fiyat = porsiyonFiyat(birimFiyat, p);
      await tx.adisyonKalem.update({
        where: { id: kalemId },
        data: {
          birimFiyat: fiyat,
          adet: adetN,
          porsiyon: p,
          yarim: yarimMi(p),
          ikram: !!ikram,
          not: yeniNot,
          ...(yeniIcerik ? { menuIcerik: yeniIcerik } : {}),
          ...(yeniBasilmis !== undefined ? { gonderilenAdet: yeniBasilmis } : {}),
        },
      });
    }

    await toplamYenidenHesapla(tx, adisyonId);
    const k = await kapatKontrol(tx, adisyonId);
    return { ...k, uyari, masaAd, fisVar };
  });

  await tetikle(
    SALON_KANAL,
    sonuc.kapandi ? OLAY_ADISYON_KAPANDI : OLAY_MASA,
    { masaId: sonuc.masaId }
  );
  await tetikle(MUTFAK_KANAL, OLAY_MUTFAK, {}); // kalem değişimi mutfağa yansısın
  // Fiş yanıtı bekletmesin (garson ekranı optimistik); iletilemezse giden
  // kutusunda kalır, sonraki Gönder/düzenlemede sırasıyla yeniden denenir.
  if (sonuc.fisVar) after(() => bekleyenFisleriIlet().then(() => undefined));

  // İptal/azaltma uyarısı — mutfağa gitmiş bir kalem silindiyse/azaltıldıysa
  // mutfak ekranını uyar (israf önleme). İçecek/tatlı gibi mutfağa gitmeyenler atlanır.
  // Set menüde istasyon başına tek uyarı.
  const { uyari, masaAd } = sonuc;
  const istasyonaGore = new Map<string, KalemParcasi[]>();
  for (const p of uyari.parcalar) {
    const ist = istasyonBul(katMap.get(p.urunId));
    if (ist) istasyonaGore.set(ist.key, [...(istasyonaGore.get(ist.key) ?? []), p]);
  }
  for (const [istasyon, ps] of istasyonaGore) {
    const tek = ps.length === 1;
    await tetikle(MUTFAK_KANAL, OLAY_MUTFAK_IPTAL, {
      istasyon,
      masaAd,
      urunAd: ps.map((p) => (tek || p.adet === 1 ? p.urunAd : `${p.adet}× ${p.urunAd}`)).join(' + '),
      adet: tek ? uyari.carpan * ps[0].adet : uyari.carpan,
      tur: uyari.tur,
    });
  }

  return NextResponse.json({ ok: true, kapandi: sonuc.kapandi });
}
