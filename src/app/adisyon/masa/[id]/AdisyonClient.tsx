'use client';

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useRouter } from 'next/navigation';
import type {
  AdisyonDetay,
  HedefMasa,
  IptalKaydi,
  KalemDetay,
} from '@/lib/adisyon';
import type { Urun, UrunGrubu } from '@/lib/menu';
import type { AdisyonOzet } from '@/lib/types';
import { snapshotMasaGuncelle } from '@/lib/salon-snapshot';
import { gecenSure, para } from '@/lib/format';
import { ODEME_ARACLARI, YEMEK_KARTLARI, type OdemeArac } from '@/lib/odeme';
import { useNow } from '@/lib/useNow';
import {
  PORSIYONLAR,
  porsiyonFiyat,
  porsiyonRozet,
  tamFiyat,
  type Porsiyon,
} from '@/lib/porsiyon';
import { AdisyonFis } from '@/components/receipt/AdisyonFis';
import { MutfakFisi } from '@/components/receipt/MutfakFisi';
import {
  duzenlemeBasimKarari,
  fisIstasyonuBul,
  type FisIstasyonu,
  gonderilmemisAdet,
  mutfakGruplari,
  tekliGrupSecenekleri,
  TUM_NOT_SECENEKLERI,
} from '@/lib/mutfak';
import {
  adlariTazele,
  icerikOzeti,
  menuBirimFiyat,
  mutfakParcalari,
  setMenuBul,
  setMenuUrunId,
  varsayilanIcerik,
  type MenuKalemi,
  type SetMenu,
} from '@/lib/set-menu';
import {
  SetMenuIcerikDuzenle,
  SetMenuKartlari,
  type SatistakiMenu,
} from '@/components/SetMenuKartlari';
import { Ikon, type IkonAd } from '@/components/PosIkon';
import {
  anahtarGelal,
  anahtarMasa,
  ekranAcildi,
  ekranKapandi,
  gonder,
  gonderimDinle,
  hedefAyarla,
  kalemMutasyonu,
  kuyrukBitir,
  oku as taslakOku,
  sayfaKapaniyor,
  taslakDetayi,
  taslakEkle,
  taslakGuncelle,
  taslakSil,
  useTaslak,
  useUzakTaslak,
  uzakAktif,
} from '@/lib/taslak';

type Modal = null | 'bol' | 'masa' | 'kalemTasi' | 'fis' | 'mutfak' | 'indirim';
// Ürün bazlı bölme zaten "hesaptan seç + Öde" ile yapılır; Böl modalı yalnızca
// modal gerektiren iki yöntem içindir.
type BolYontem = 'esit' | 'serbest';

// Set menülerin sekme anahtarı (ürün kategorileriyle çakışmaz).
const SET_MENU_KAT = '__set-menu';

// Ödeme aracı seçicide dar sütuna sığan kısa etiketler.
const ARAC_KISA: Record<string, string> = { yemek: 'Yemek' };

// Kaydedilmiş (sunucudaki) kalemlere optimistik güncellemeler — hesaba ANINDA
// yansır. Yeni ürünler buraya değil TASLAĞA girer (src/lib/taslak.ts).
type OptAksiyon =
  | { tip: 'guncelle'; id: number; veri: Partial<KalemDetay> }
  | { tip: 'sil'; id: number };

// Kısmi ödemede local bölünen "ödendi" parçanın geçici id'si — sunucu gerçek
// id'yi dönene dek. Taslak tid'leri (-1, -2, …) ile çakışmasın diye ayrı aralık.
let sonGeciciId = -1_000_000_000;
function yeniGeciciId(): number {
  return --sonGeciciId;
}

// Birleşik not metnini (örn. "Acılı, az ekmek") hazır çipler + serbest nota ayırır.
function notAyikla(not: string | null): { notlar: Set<string>; serbest: string } {
  if (!not) return { notlar: new Set(), serbest: '' };
  const parcalar = not.split(',').map((s) => s.trim()).filter(Boolean);
  const notlar = new Set<string>();
  const serbest: string[] = [];
  for (const p of parcalar) {
    if (TUM_NOT_SECENEKLERI.includes(p)) notlar.add(p);
    else serbest.push(p);
  }
  return { notlar, serbest: serbest.join(', ') };
}

// Hazır pişirme tercihi çipleri artık kategori bazlı (src/lib/mutfak.ts):
// kebap/lahmacun'a özel gruplar düzenle popover'ında ürünün kategorisine göre
// gösterilir; serbest not da eklenebilir.

// Ürün ızgarası: sepet/hesap state'i değişince GEREKSİZ yere render olmasın diye
// memoize. onEkle stabil (useCallback) ve urunler referansı sabit olduğundan
// dokunuşta tüm kartlar yeniden render edilmez → optimistik güncelleme anında boyanır.
const UrunIzgara = memo(function UrunIzgara({
  urunler,
  adetler,
  onEkle,
}: {
  urunler: Urun[];
  adetler: Record<string, number>; // urunId → sepetteki toplam adet
  onEkle: (u: Urun) => void;
}) {
  return (
    <div className="grid grid-cols-3 content-start gap-2 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {urunler.map((u) => {
        const adet = adetler[u.id] ?? 0; // bu üründen sepette kaç tane var
        const sepette = adet > 0;
        return (
        <button
          key={u.id}
          onClick={() => onEkle(u)}
          disabled={!u.available}
          className={`group overflow-hidden rounded-xl border bg-slate-900/50 text-left transition-transform active:scale-[0.97] ${
            sepette
              ? 'border-amber-400 ring-2 ring-amber-400/40'
              : 'border-slate-800'
          } ${u.available ? 'hover:border-slate-600' : 'opacity-50'}`}
        >
          <div className="relative aspect-4/3 bg-slate-800">
            {u.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={u.image}
                alt={u.name}
                loading="lazy"
                className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-2xl opacity-40">
                🍽️
              </div>
            )}
            {/* Sepette ekli adet — net görünür rozet (ör. "4") */}
            {sepette && (
              <span className="absolute left-1.5 top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-amber-400 px-1.5 text-xs font-black tabular-nums text-slate-900 shadow-md">
                {adet}
              </span>
            )}
            {u.available && u.portionable && (
              <span className="absolute right-1.5 top-1.5 rounded bg-slate-900/80 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 backdrop-blur">
                ½
              </span>
            )}
            {!u.available && (
              <span className="absolute left-1.5 top-1.5 rounded bg-rose-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                Tükendi
              </span>
            )}
          </div>
          <div className="p-2">
            <div className="truncate text-xs font-semibold leading-tight">
              {u.name}
            </div>
            <div className="text-[13px] font-extrabold tabular-nums text-amber-300">
              {para(u.price)}
            </div>
          </div>
        </button>
        );
      })}
    </div>
  );
});

export function AdisyonClient({
  detay,
  gruplar,
  fisIstasyonlari,
  setMenuler: hamSetMenuler,
}: {
  detay: AdisyonDetay;
  gruplar: UrunGrubu[];
  // Fiş basan istasyonlar (paket sistemi → Ayarlar → İstasyonlar), örn. Fırın.
  // Bunlara giden ürünler YALNIZ fiş butonuyla o istasyonun yazıcısından basılır.
  fisIstasyonlari: FisIstasyonu[];
  // Tüm set menüler (satışta olmayanlar dahil — açık hesaptaki satır düzenlenebilsin).
  setMenuler: SetMenu[];
}) {
  const router = useRouter();
  const now = useNow(20000);
  const [adisyonId, setAdisyonId] = useState<number | null>(detay.adisyonId);

  // Bu ekranın TASLAĞI (gönderilmemiş ürünler) — cihazda saklı, sayfa geçişinde
  // yaşar. Masa → masaId, gel-al → adisyonId anahtarıyla.
  const taslakAnahtari =
    detay.tip === 'gelal' ? anahtarGelal(detay.adisyonId ?? 0) : anahtarMasa(detay.masaId ?? 0);
  const taslak = useTaslak(taslakAnahtari);
  const uzakTaslakZamani = useUzakTaslak(taslakAnahtari);

  // Adisyon kapanınca (tamamı ödendi) salona dön — snapshot'ta masayı BOŞ işaretle
  // ki dönüşte eski dolu hali görünmesin (taze veri arkada teyit eder).
  const donSalonaBos = useCallback(() => {
    if (detay.masaId != null) snapshotMasaGuncelle(detay.masaId, null);
    router.push('/adisyon');
  }, [detay.masaId, router]);
  // Satışta set menü varsa (örn. Ramazan) ekran o sekmeyle açılır: tek dokunuşla ekle.
  const [aktifKat, setAktifKat] = useState<string>(
    hamSetMenuler.some((m) => m.satista) ? SET_MENU_KAT : (gruplar[0]?.key ?? '')
  );
  // Ödeme/taşıma seçimi: satır id → seçilen adet ("4× Adana"dan 1'i).
  const [secili, setSecili] = useState<Map<number, number>>(new Map());
  const [modal, setModal] = useState<Modal>(null);
  const [bolYontem, setBolYontem] = useState<BolYontem>('esit');
  const [kisiSayisi, setKisiSayisi] = useState(2);
  const [odenenPay, setOdenenPay] = useState(1);
  const [serbestTutar, setSerbestTutar] = useState('');
  const [arac, setArac] = useState<OdemeArac>('nakit'); // seçili ödeme aracı
  const [yemekKarti, setYemekKarti] = useState<string | null>(null); // arac='yemek' iken marka
  const [islem, setIslem] = useState(false);
  const [hata, setHata] = useState<string | null>(null);
  // Mobilde Hesap, alttan açılan modal (bottom-sheet). Masaüstünde yan panel
  // her zaman görünür; bu durum yalnızca <md ekranlarda etkili.
  const [hesapAcik, setHesapAcik] = useState(false);

  // Düzenle popover'ı: dokunulan SEPET KALEMİ + adet/porsiyon/not seçimi
  const [duzenle, setDuzenle] = useState<KalemDetay | null>(null);
  // "Seçerek ekle" ile yeni açılan satır: pencere kaydedilmeden kapatılırsa geri alınır.
  const [yeniSatirId, setYeniSatirId] = useState<number | null>(null);
  const [pAdet, setPAdet] = useState(1);
  const [pPorsiyon, setPPorsiyon] = useState<Porsiyon>(1);
  const [pIkram, setPIkram] = useState(false);
  const [pNotlar, setPNotlar] = useState<Set<string>>(new Set());
  const [pSerbest, setPSerbest] = useState('');
  const [pIcerik, setPIcerik] = useState<MenuKalemi[] | null>(null); // set menü satırında

  // İndirim modalı: tip + değer girişi
  const [indTip, setIndTip] = useState<'yuzde' | 'tutar'>('yuzde');
  const [indDeger, setIndDeger] = useState('');

  const aktifGrup = gruplar.find((g) => g.key === aktifKat) ?? gruplar[0];

  // urunId → ürün (düzenlemede portionable / temel fiyat bilgisi için)
  const urunMap = useMemo(() => {
    const m = new Map<string, Urun>();
    for (const g of gruplar) for (const u of g.urunler) m.set(u.id, u);
    return m;
  }, [gruplar]);

  const urunFiyat = useCallback((id: string) => urunMap.get(id)?.price, [urunMap]);
  const setMenuler = useMemo(
    () => hamSetMenuler.map((m) => adlariTazele(m, (id) => urunMap.get(id)?.name)),
    [hamSetMenuler, urunMap]
  );
  const satistakiMenuler = useMemo<SatistakiMenu[]>(
    () =>
      setMenuler
        .filter((m) => m.satista)
        .map((tanim) => {
          const { icerik, eksik } = varsayilanIcerik(tanim, (id) => urunMap.has(id));
          const fiyat = menuBirimFiyat(tanim, icerik, urunFiyat) ?? tanim.fiyat;
          return { tanim, icerik, eksik, fiyat };
        }),
    [setMenuler, urunMap, urunFiyat]
  );
  // Sekme, menü satıştan kalkınca boşta kalmasın.
  const menuSekmesi = aktifKat === SET_MENU_KAT && satistakiMenuler.length > 0;

  // İKİ KATMANLI SEPET (POS sektöründeki "gönderilmemiş / gönderilmiş" modeli):
  //  · TASLAK: yeni dokunulan ürünler. Ağa gitmez, anında; "Kaydet" veya ekrandan
  //    çıkış tek istekte kaydeder (src/lib/taslak.ts). Fiş ayrı butonla basılır.
  //  · KAYITLI (optimistikKalemler): sunucudaki satırlar. Düzenle/sil ANINDA
  //    sunucuya gider (gönderilmiş ürünün iptali mutfağı ilgilendirir).
  // Bir arka plan yazımı başarısız olursa kayitHatasi banner'ı kullanıcıyı
  // uyarır (sessiz tutarsızlık olmaz); "Yenile" sunucu gerçeğiyle eşitler.
  const [optimistikKalemler, setKalemler] = useState<KalemDetay[]>(detay.kalemler);
  const taslakKalemler = useMemo(() => taslak.kalemler.map(taslakDetayi), [taslak.kalemler]);
  // Uçuştaki gönderim partisi: tekrar deneme aynı içeriği yollasın diye düzenlenemez.
  const kilitliTaslak = useMemo(() => new Set(taslak.giden?.tids ?? []), [taslak.giden]);
  // Hesap = kayıtlı + taslak (müşterinin borcu taslağı da içerir).
  const tumKalemler = useMemo(
    () => [...optimistikKalemler, ...taslakKalemler],
    [optimistikKalemler, taslakKalemler]
  );
  const optimistikUygula = useCallback((a: OptAksiyon) => {
    setKalemler((state) => {
      switch (a.tip) {
        case 'guncelle':
          return state.map((k) => (k.id === a.id ? { ...k, ...a.veri } : k));
        case 'sil':
          return state.filter((k) => k.id !== a.id);
      }
    });
  }, []);

  // Tutar bazlı ödemeler (eşit/serbest/tam) KALAN'dan ANINDA düşsün.
  const [optEkstraOdenen, setOptEkstraOdenen] = useState(0);
  const ekstraOdenenEkle = useCallback(
    (miktar: number) => setOptEkstraOdenen((s) => s + miktar),
    []
  );

  // İptal edilen kalem, alttaki "İptaller" listesinde de ANINDA görünsün.
  const [optIptaller, setOptIptaller] = useState<IptalKaydi[]>(detay.iptaller);
  const iptalEkle = useCallback(
    (yeni: IptalKaydi) => setOptIptaller((s) => [...s, yeni]),
    []
  );

  // İndirim de sepete ANINDA yansısın.
  const [optIndirimDurum, indirimDurumAyarla] = useState<{
    tip: 'yuzde' | 'tutar' | null;
    deger: number;
  }>({
    tip: detay.indirimTip as 'yuzde' | 'tutar' | null,
    deger: detay.indirimDeger,
  });

  // Bir arka plan yazımı başarısız olduğunda true → uyarı banner'ı göster.
  const [kayitHatasi, setKayitHatasi] = useState(false);
  // await sonrası SENKRON okunabilsin diye ref kopyası (ödeme/taşıma drain'inden
  // sonra "yazım başarısız mı" kontrolü için — eksik hesap kapatmayı engeller).
  const kayitHatasiRef = useRef(false);
  const kayitBasarisiz = useCallback(() => {
    kayitHatasiRef.current = true;
    setKayitHatasi(true);
  }, []);

  // SUNUCU GERÇEĞİYLE EŞİTLEME: birleştir/kalem-taşı/ödeme-hatası veya "Yenile"
  // router.refresh ile detay'ı tazeleyince local state'i ona göre sıfırla.
  // React'in önerdiği "prop değişince state sıfırla" deseni (effect DEĞİL, render
  // sırasında). Normal ekleme akışında refresh YOK → detay sabit → çalışmaz.
  const [oncekiDetay, setOncekiDetay] = useState(detay);
  if (detay !== oncekiDetay) {
    setOncekiDetay(detay);
    setKalemler(detay.kalemler);
    setOptIptaller(detay.iptaller);
    indirimDurumAyarla({
      tip: detay.indirimTip as 'yuzde' | 'tutar' | null,
      deger: detay.indirimDeger,
    });
    setOptEkstraOdenen(0);
    setKayitHatasi(false);
  }

  // await sonrası (gönderim/ödeme) güncel adisyon id'sini okumak için ref.
  // kayitHatasiRef ayrıca kayitBasarisiz()'da ANINDA yazılır → drain sonrası okunur.
  const adisyonIdRef = useRef(adisyonId);
  useEffect(() => {
    adisyonIdRef.current = adisyonId;
    kayitHatasiRef.current = kayitHatasi;
  });

  // Optimistik toplam / KALAN (anında güncellensin). İkram toplama girmez;
  // indirim toplamdan düşer (yüzdeyse optimistik toplam üstünden anlık kayar).
  const optToplam = tumKalemler
    .filter((k) => !k.ikram)
    .reduce((s, k) => s + k.birimFiyat * k.adet, 0);
  const optIndirim = optIndirimDurum.tip
    ? optIndirimDurum.tip === 'yuzde'
      ? Math.min((optToplam * optIndirimDurum.deger) / 100, optToplam)
      : Math.min(optIndirimDurum.deger, optToplam)
    : 0;
  const optKalemOdenen = optimistikKalemler
    .filter((k) => k.durum === 'odendi' && !k.ikram)
    .reduce((s, k) => s + k.birimFiyat * k.adet, 0);
  const optKalan =
    optToplam - optIndirim - optKalemOdenen - detay.odenenTutar - optEkstraOdenen;
  const kalemAdet = tumKalemler.reduce((s, k) => s + k.adet, 0);

  // Fiş, ekrandaki OPTİMİSTİK sepeti göstersin (eski sunucu detayını değil) — yeni
  // eklenen ürünler anında fişe yansısın. "Ödenen" optKalan ile tutarlı türetilir.
  const fisOdenen = optKalemOdenen + detay.odenenTutar + optEkstraOdenen;
  const fisDetay: AdisyonDetay = {
    ...detay,
    kalemler: tumKalemler,
    toplam: optToplam,
    indirim: optIndirim,
    indirimTip: optIndirimDurum.tip,
    indirimDeger: optIndirimDurum.deger,
    tahsilatToplam: fisOdenen,
    kalan: Math.max(0, optKalan),
  };

  // Menü kartlarında "sepette kaç tane" rozeti için: urunId → toplam adet.
  // Sadece sepet değişince yeniden hesaplanır (modal vb. ızgarayı render etmesin).
  const urunAdetleri = useMemo(() => {
    const m: Record<string, number> = {};
    for (const k of tumKalemler) m[k.urunId] = (m[k.urunId] ?? 0) + k.adet;
    return m;
  }, [tumKalemler]);

  // ← Salon'a dönmeden ÖNCE: bu masanın güncel tutarını salon snapshot'ına yaz
  // ki dönüşte eski tutar "flash"ı olmasın; masa da kısa parlar (dolu ise).
  // Taslak varsa (arkada gönderiliyor) masa dolu görünür.
  const salonOzetiYaz = useCallback(() => {
    if (detay.masaId == null) return; // gel-al → salonda masa yok
    const ozet: AdisyonOzet | null =
      adisyonId != null || kalemAdet > 0
        ? {
            id: adisyonId ?? 0,
            acilis: detay.acilis ?? new Date().toISOString(),
            toplam: optToplam,
            kalan: Math.max(0, optKalan),
            kalemSayisi: kalemAdet,
            kismiOdeme:
              (detay.tahsilatToplam > 0 || optEkstraOdenen > 0) &&
              optKalan > 0.001,
          }
        : null;
    snapshotMasaGuncelle(detay.masaId, ozet);
  }, [
    detay.masaId,
    detay.acilis,
    detay.tahsilatToplam,
    adisyonId,
    optToplam,
    optKalan,
    kalemAdet,
    optEkstraOdenen,
  ]);

  // Taşı/Birleştir hedef masaları: modal açılırken çekilir (masa açılışının
  // kritik yolunda değil). Her açılışta TAZE çekilir — masaların doluluğu bu
  // arada değişmiş olabilir; varsa önceki liste yenisi gelene dek gösterilir.
  const [hedefMasalar, setHedefMasalar] = useState<HedefMasa[] | null>(null);
  const hedefleriYukle = useCallback(() => {
    if (detay.masaId == null) return; // gel-al → masa işlemi yok
    void fetch(`/api/masa/hedefler?haric=${detay.masaId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j: { masalar: HedefMasa[] }) => setHedefMasalar(j.masalar))
      .catch(() => setHata('Masa listesi yüklenemedi'));
  }, [detay.masaId]);

  // Kalemleri kaynakMasa'ya göre grupla (kendi + birleştirmeden gelenler)
  const { kendi, ekGruplar } = useMemo(() => {
    const kendi: KalemDetay[] = [];
    const m = new Map<string, KalemDetay[]>();
    for (const k of optimistikKalemler) {
      if (!k.kaynakMasa) kendi.push(k);
      else {
        const arr = m.get(k.kaynakMasa) ?? [];
        arr.push(k);
        m.set(k.kaynakMasa, arr);
      }
    }
    return { kendi, ekGruplar: [...m.entries()] };
  }, [optimistikKalemler]);

  // Seçili satırlar + seçilen adet. Satır bu arada azaltıldıysa seçim ona kırpılır.
  const seciliKalemler = optimistikKalemler.flatMap((k) => {
    const n = secili.get(k.id);
    return n && k.durum === 'acik' && !k.ikram ? [{ k, adet: Math.min(n, k.adet) }] : [];
  });
  const seciliAdet = seciliKalemler.reduce((s, x) => s + x.adet, 0);
  const seciliToplam = seciliKalemler.reduce((s, x) => s + x.k.birimFiyat * x.adet, 0);

  // İşaretle → 1 adet (genelde "benimkini alayım"); kaldır → seçimden çıkar.
  function toggleSecili(id: number) {
    setSecili((s) => {
      const n = new Map(s);
      if (n.has(id)) n.delete(id);
      else n.set(id, 1);
      return n;
    });
  }
  function seciliAdetAyarla(id: number, adet: number) {
    setSecili((s) => new Map(s).set(id, Math.max(1, adet)));
  }

  // Satırın fişinin çıkacağı istasyonların adları (set menü birden çok istasyona
  // dağılabilir; boş = fiş basmaz).
  const istasyonlari = useCallback(
    (k: KalemDetay) => [
      ...new Set(
        mutfakParcalari(k).flatMap(
          (p) => fisIstasyonuBul(fisIstasyonlari, p.urunId, urunMap.get(p.urunId)?.category)?.ad ?? []
        )
      ),
    ],
    [fisIstasyonlari, urunMap]
  );

  // Kaydedilmiş satırdaki değişiklikler ve gönderimler TEK global FIFO kuyrukta
  // (src/lib/taslak.ts) — ör. "4'e düşür" ile ardından gönderilen "+1 lahmacun"
  // sunucuda kullanıcı sırasıyla işlenir. UI yine ANINDA güncellenir.

  // Ürüne dokun → TASLAĞA (ağ yok, anında). Aynı sade ürüne tekrar dokunulursa
  // taslak satırın adedi artar. "Kaydet" ya da çıkışta tek istekte yazılır.
  const hizliEkle = useCallback(
    (urun: Urun) => {
      if (!urun.available) return;
      setHata(null);
      taslakEkle(taslakAnahtari, urun);
    },
    [taslakAnahtari]
  );

  // Set menü: tek dokunuş varsayılan içerikle ekler (hesapta tek satır).
  const menuEkle = useCallback(
    (m: SatistakiMenu, ayri = false) => {
      setHata(null);
      return taslakEkle(
        taslakAnahtari,
        { id: setMenuUrunId(m.tanim.id), name: m.tanim.ad, price: m.fiyat, menuIcerik: m.icerik },
        ayri
      );
    },
    [taslakAnahtari]
  );
  const hizliMenuEkle = useCallback((m: SatistakiMenu) => void menuEkle(m), [menuEkle]);

  // Sepet kalemine dokun → o kalemi düzenle (adet / porsiyon / not). Ödenmiş kalem
  // ve uçuştaki (gönderilmekte olan) taslak satır düzenlenemez.
  function duzenleAc(k: KalemDetay) {
    if (k.durum !== 'acik') return;
    if (kilitliTaslak.has(k.id)) {
      setHata('Bu ürün şu an kaydediliyor — bitince düzenleyebilirsin.');
      return;
    }
    setDuzenle(k);
    setYeniSatirId(null);
    setPAdet(k.adet);
    setPPorsiyon(k.porsiyon as Porsiyon);
    setPIkram(k.ikram);
    setPIcerik(k.menuIcerik);
    // Set menüde satır geneli not yalnız serbest metindir; çipler parçalara aittir.
    const { notlar, serbest } = k.menuIcerik
      ? { notlar: new Set<string>(), serbest: k.not ?? '' }
      : notAyikla(k.not);
    setPNotlar(notlar);
    setPSerbest(serbest);
  }

  // Düzenlenen satırın tam porsiyon fiyatı: satırın KİLİTLİ fiyatı; set menüde
  // içerik değiştiyse yalnız farkı (ek fiyat / çıkarma indirimi) eklenir.
  function duzenleBaz(k: KalemDetay): number {
    const baz = tamFiyat(k.birimFiyat, k.porsiyon);
    const tanim = setMenuBul(setMenuler, k.urunId);
    if (!tanim || !k.menuIcerik || !pIcerik) return baz;
    const eski = menuBirimFiyat(tanim, k.menuIcerik, urunFiyat);
    const yeni = menuBirimFiyat(tanim, pIcerik, urunFiyat);
    return eski === null || yeni === null ? baz : Math.max(0, baz + yeni - eski);
  }

  function duzenleOnayla() {
    const k = duzenle;
    if (!k) return;
    const baz = duzenleBaz(k);
    const notlar = [...pNotlar];
    if (pSerbest.trim()) notlar.push(pSerbest.trim());
    const not = notlar.join(', ') || null;

    setDuzenle(null);
    setHata(null);

    // Taslak satır: yalnız cihazda değişir (mutfağa henüz gitmedi → fiş/iptal yok).
    if (k.id < 0) {
      const yeni = {
        adet: pAdet,
        porsiyon: pPorsiyon,
        ikram: pIkram,
        not,
        ...(pIcerik ? { menuIcerik: pIcerik, tamFiyat: baz } : {}),
      };
      if (!taslakGuncelle(taslakAnahtari, k.id, yeni)) {
        setHata('Bu ürün şu an kaydediliyor — bitince düzenleyebilirsin.');
      }
      return;
    }

    // Kayıtlı satır: local ANINDA, kayıt kuyrukta.
    // Fişli istasyonda basılmış adet: sunucuyla AYNI kural (İPTAL/DEĞİŞİKLİK fişi
    // sunucuda basılır; burada yalnız "gönderilmemiş" sayacı doğru kalsın).
    const fisli = istasyonlari(k).length > 0 || istasyonlari({ ...k, menuIcerik: pIcerik }).length > 0;
    const karar = fisli
      ? duzenlemeBasimKarari(k, { adet: pAdet, porsiyon: pPorsiyon, not, menuIcerik: pIcerik })
      : null;
    optimistikUygula({
      tip: 'guncelle',
      id: k.id,
      veri: {
        adet: pAdet,
        porsiyon: pPorsiyon,
        ikram: pIkram,
        birimFiyat: porsiyonFiyat(baz, pPorsiyon),
        not,
        menuIcerik: pIcerik,
        ...(karar ? { gonderilenAdet: karar.gonderilenAdet } : {}),
      },
    });
    kalemMutasyonu(taslakAnahtari, async () => {
      const r = await fetch('/api/kalem/guncelle', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kalemId: k.id,
          birimFiyat: baz,
          adet: pAdet,
          porsiyon: pPorsiyon,
          ikram: pIkram,
          not,
          ...(pIcerik ? { menuIcerik: pIcerik } : {}),
        }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if ((await r.json().catch(() => ({})))?.kapandi) adisyonKapandi();
    }).catch(kayitBasarisiz);
  }

  // Adisyon (boşaldığı/sıfırlandığı için) sunucuda kapandı: kullanıcıyı SALONA
  // ATMA — kendisi "← Salon"a basana dek ekranda kalsın. Yeni ürün gönderilirse
  // sunucu (masaId ile) taze adisyon açar.
  function adisyonKapandi() {
    setAdisyonId(null);
    adisyonIdRef.current = null;
  }

  // İndirim modalını mevcut değerle aç
  function indirimAc() {
    setIndTip(optIndirimDurum.tip === 'tutar' ? 'tutar' : 'yuzde');
    setIndDeger(optIndirimDurum.tip ? String(optIndirimDurum.deger) : '');
    setHata(null);
    setModal('indirim');
  }

  // Ödeme / indirim / masa işlemi ÖNCESİ: taslak (varsa) kaydedilsin — sunucu
  // TAM kalem setini görsün, eksik hesap kapanmasın. Kuyruk da boşalır.
  // false = gönderilemedi (hata ekranda) → işlem yapılmaz.
  async function onceGonder(): Promise<boolean> {
    const s = taslakOku(taslakAnahtari);
    if (s.kalemler.length > 0 || s.giden) {
      const r = await gonder(taslakAnahtari);
      if (!r.ok) {
        setHata(`Sipariş kaydedilemedi, işlem yapılmadı — ${r.hata}`);
        return false;
      }
    }
    await kuyrukBitir();
    return true;
  }

  // Hesap geneli indirim uygula / kaldır
  function indirimUygula(tip: 'yuzde' | 'tutar' | null, deger: number) {
    setModal(null);
    setHata(null);
    // Sepetteki indirim satırı ANINDA güncellensin (kaldırınca tip=null).
    indirimDurumAyarla({ tip, deger: tip ? deger : 0 });
    void (async () => {
      try {
        // Yeni masada adisyon ancak taslak gönderilince açılır.
        if (!(await onceGonder())) return;
        const aid = adisyonIdRef.current;
        if (aid == null) return;
        const r = await fetch('/api/adisyon/indirim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ adisyonId: aid, tip, deger }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if ((await r.json().catch(() => ({})))?.kapandi) adisyonKapandi();
      } catch {
        kayitBasarisiz();
      }
    })();
  }

  // Kalemi sil (sepet satırındaki × ve düzenleme popover'ı bunu kullanır).
  //  · Taslak satır: mutfağa gitmedi → serbestçe, iz bırakmadan silinir.
  //  · Kayıtlı (gönderilmiş) satır: soru sormadan İPTAL kaydı düşülerek silinir
  //    (İptaller listesinde/geçmişte iz kalır).
  // Ödenmiş kalem ve uçuştaki taslak satır silinemez.
  function kalemSil(k: KalemDetay) {
    if (k.durum !== 'acik') return;
    setHata(null);
    if (k.id < 0) {
      if (!taslakSil(taslakAnahtari, k.id)) {
        setHata('Bu ürün şu an kaydediliyor — bitince silebilirsin.');
      }
      return;
    }
    iptalEt(k);
  }

  function iptalEt(k: KalemDetay) {
    // Local'den ANINDA kalk + İptaller listesine düş.
    optimistikUygula({ tip: 'sil', id: k.id });
    iptalEkle({
      id: -(optIptaller.length + 1), // yalnız liste anahtarı (sunucu id'leri pozitif)
      urunAd: k.urunAd,
      adet: k.adet,
      tutar: k.ikram ? 0 : k.birimFiyat * k.adet,
      sebep: null,
      zaman: new Date().toISOString(),
    });
    kalemMutasyonu(taslakAnahtari, async () => {
      const r = await fetch('/api/kalem/guncelle', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kalemId: k.id, sil: true }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if ((await r.json().catch(() => ({})))?.kapandi) adisyonKapandi();
    }).catch(kayitBasarisiz);
  }

  function duzenleVazgec() {
    if (duzenle && duzenle.id === yeniSatirId) taslakSil(taslakAnahtari, duzenle.id);
    setDuzenle(null);
  }

  function duzenleSil() {
    if (!duzenle) return;
    const k = duzenle;
    setDuzenle(null);
    kalemSil(k);
  }

  // Tercih çipi aç/kapat. Tek-seç (Pişirme/Acı gibi) grupta yeni seçenek
  // eklenirken aynı grubun diğer seçeneği otomatik kalkar (radio davranışı).
  function notCevir(n: string) {
    const kategori = duzenle ? urunMap.get(duzenle.urunId)?.category : undefined;
    setPNotlar((s) => {
      const yeni = new Set(s);
      if (yeni.has(n)) {
        yeni.delete(n);
      } else {
        const grup = tekliGrupSecenekleri(kategori, n);
        if (grup) for (const o of grup) yeni.delete(o); // gruptaki eski seçimi temizle
        yeni.add(n);
      }
      return yeni;
    });
  }

  // Ortak POST + sonrası (masa taşı / birleştir / kalem taşı).
  // body fonksiyon olabilir: taslak gönderilip kuyruk boşaldıktan SONRA
  // değerlendirilir (yeni masada adisyon id'si ancak o an belli olur).
  async function api(
    path: string,
    body: object | (() => object),
    sonra: (j: { kapandi?: boolean; hedefMasaId?: number }) => void
  ) {
    setIslem(true);
    setHata(null);
    try {
      // Önce taslak + bekleyen yazımlar → taşıma/birleştirme TAM kalem setiyle.
      if (!(await onceGonder())) return;
      if (kayitHatasiRef.current) {
        setHata('Bazı ürünler kaydedilemedi — üstteki "Yenile" ile eşitle, sonra tekrar dene.');
        return;
      }
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(typeof body === 'function' ? body() : body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setHata(j?.error ?? 'İşlem başarısız');
        return;
      }
      setModal(null);
      setSecili(new Map());
      sonra(j);
    } finally {
      setIslem(false);
    }
  }

  // Ödeme: KALAN/kalemler local'de ANINDA güncellenir, ağ ARKADA gider. Başarıda
  // adisyon kapandıysa salona döner; kapanmadıysa local zaten doğru (refresh yok).
  // Hata olursa router.refresh ile sunucu gerçeğine eşitlenir (optimistik ödeme
  // geri alınır, KALAN eski haline döner).
  function odemeIste(
    path: string,
    body: () => object, // taslak gönderilip kuyruk boşaldıktan sonra değerlendirilir
    optimistik: () => void,
    hepKapanir = false,
    basarida?: (j: { bolunen?: { kaynakId: number; id: number }[] }) => void
  ) {
    setHata(null);
    setModal(null);
    setSecili(new Map());
    void (async () => {
      setIslem(true);
      try {
        // KRİTİK: ödeme öncesi taslak kaydedilsin (fiş basılmaz), bekleyen
        // yazımlar bitsin. Aksi halde sunucu hesabı EKSİK kalemle kapatır.
        if (!(await onceGonder())) return;
        if (kayitHatasiRef.current) {
          setHata('Bazı ürünler kaydedilemedi — üstteki "Yenile" ile eşitle, sonra tekrar dene.');
          return;
        }
        optimistik(); // KALAN'ı anında düş (kalemler artık sunucuda kesin)
        const res = await fetch(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body()),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          setHata(j?.error ?? 'İşlem başarısız');
          router.refresh(); // optimistik ödemeyi sunucu gerçeğine geri çek
          return;
        }
        if (hepKapanir || j?.kapandi) donSalonaBos();
        else basarida?.(j);
      } catch {
        setHata('Bağlantı hatası');
        router.refresh();
      } finally {
        setIslem(false);
      }
    })();
  }

  // Ödeme aracı 'yemek' ise seçili kart markası gönderilir (yoksa null).
  const aracDetay = arac === 'yemek' ? yemekKarti : null;
  // Hesap var mı: kayıtlı adisyon ya da (gönderilince açılacak) taslak.
  const hesapVar = adisyonId != null || taslakKalemler.length > 0;

  const hesabiKapat = () => {
    if (!hesapVar || optKalan <= 0.001) return;
    const kalan = optKalan;
    odemeIste(
      '/api/odeme/tam',
      () => ({ adisyonId: adisyonIdRef.current, arac, aracDetay }),
      () => ekstraOdenenEkle(kalan),
      true
    );
  };

  // Seçim → istek gövdesi (yalnız kayıtlı satırlar seçilebilir: gerçek id).
  const secimGovdesi = () => seciliKalemler.map(({ k, adet }) => ({ id: k.id, adet }));

  const odeKalem = () => {
    if (!adisyonId || seciliKalemler.length === 0) return;
    const secim = secimGovdesi();
    // Kısmi seçimde satır local'de de bölünür: geçici id'li "ödendi" parça
    // kaynağın hemen altına girer; sunucu gerçek id'yi dönünce değiştirilir.
    // Geçici id'ler güncelleyicinin DIŞINDA üretilir (updater saf kalmalı —
    // StrictMode iki kez çağırabilir).
    const adetler = new Map(secim.map((s) => [s.id, s.adet]));
    const geciciId = new Map(secim.map((s) => [s.id, yeniGeciciId()])); // kaynakId → geçici id
    odemeIste(
      '/api/odeme/kalem',
      () => ({ adisyonId: adisyonIdRef.current, secim, arac, aracDetay }),
      () =>
        setKalemler((state) =>
          state.flatMap((k) => {
            const n = adetler.get(k.id);
            if (!n) return [k];
            if (n >= k.adet) return [{ ...k, durum: 'odendi' }];
            const id = geciciId.get(k.id)!;
            return [{ ...k, adet: k.adet - n }, { ...k, id, adet: n, durum: 'odendi' }];
          })
        ),
      false,
      (j) => {
        const gercek = new Map<number, number>(); // geçici → gerçek
        for (const b of j.bolunen ?? []) {
          const g = geciciId.get(b.kaynakId);
          if (g != null) gercek.set(g, b.id);
        }
        if (gercek.size > 0)
          setKalemler((state) => state.map((k) => (gercek.has(k.id) ? { ...k, id: gercek.get(k.id)! } : k)));
      }
    );
  };

  const odeEsit = () => {
    if (!hesapVar) return;
    const tutar = (optToplam / Math.max(1, kisiSayisi)) * odenenPay;
    odemeIste(
      '/api/odeme/esit',
      () => ({ adisyonId: adisyonIdRef.current, kisiSayisi, odenenPay, arac, aracDetay }),
      () => ekstraOdenenEkle(tutar)
    );
  };

  const odeSerbest = () => {
    const tutar = Number(serbestTutar);
    if (!hesapVar || !(tutar > 0)) {
      setHata('Geçerli bir tutar gir');
      return;
    }
    setSerbestTutar('');
    odemeIste(
      '/api/odeme/serbest',
      () => ({ adisyonId: adisyonIdRef.current, tutar, arac, aracDetay }),
      () => ekstraOdenenEkle(tutar)
    );
  };

  const masaTasi = (hedefMasaId: number) =>
    hesapVar &&
    api('/api/masa/tasi', () => ({ adisyonId: adisyonIdRef.current, hedefMasaId }), () =>
      router.push(`/adisyon/masa/${hedefMasaId}`)
    );

  const birlestir = (kaynakAdisyonId: number) =>
    api(
      '/api/masa/birlestir',
      () => ({ kaynakAdisyonId, hedefAdisyonId: adisyonIdRef.current }),
      () => router.refresh()
    );

  const kalemTasi = (hedefMasaId: number) =>
    api('/api/kalem/tasi', { secim: secimGovdesi(), hedefMasaId }, () => router.refresh());

  // --- KAYDET ve FİŞ GÖNDER (iki ayrı eylem) -----------------------------------
  // Kaydet: taslak ürünler yazılır, fiş BASILMAZ. Çıkış ve ödeme de böyledir.
  // Fiş gönder: taslağı kaydeder + basılmamış adetleri istasyon başına tek fişte
  // (örn. Fırın yazıcısı) basar.
  // Sonradan eklenenler "EK SİPARİŞ" fişiyle yalnız farkı basar.
  const bekleyen = useMemo(() => {
    // Kayıtlı satırlarda basılmamış fark (ör. gönderilmiş satırın adedi artırıldı).
    let fisAdet = 0;
    const istasyonlar = new Set<string>();
    for (const k of optimistikKalemler) {
      const adlar = istasyonlari(k);
      const n = adlar.length > 0 ? gonderilmemisAdet(k) : 0;
      if (n > 0) {
        fisAdet += n;
        for (const ad of adlar) istasyonlar.add(ad);
      }
    }
    let taslakAdet = 0;
    for (const k of taslakKalemler) {
      taslakAdet += k.adet;
      const adlar = istasyonlari(k);
      if (adlar.length > 0) {
        fisAdet += k.adet;
        for (const ad of adlar) istasyonlar.add(ad);
      }
    }
    return { fisAdet, taslakAdet, istasyonlar: [...istasyonlar] };
  }, [optimistikKalemler, taslakKalemler, istasyonlari]);

  // Bu ekranda en son ne gönderildi (✓ çubuğu için).
  const [sonGonderim, setSonGonderim] = useState<string | null>(null);
  // Gönderim/yazıcı hatası yöneticide tutulur (salon kartı da aynısını gösterir).
  const gonderHata = taslak.durum === 'hata' ? taslak.hata : null;
  const gonderiliyor = taslak.durum === 'gonderiliyor';

  const gonderBas = useCallback(async (fis: boolean) => {
    setSonGonderim(null);
    const r = await gonder(taslakAnahtari, { fis });
    if (!r.ok) return; // hata Kaydet çubuğunda (taslak.hata)
    const y = r.yazdirma;
    if (y?.durum === 'basildi') {
      setSonGonderim(
        y.basilan.length
          ? `Kaydedildi · ${y.basilan.map((x) => `🖨 ${x.istasyon}: ${x.adet} ürün`).join(' · ')}`
          : 'Kaydedildi'
      );
    } else if (y?.durum !== 'hata') {
      setSonGonderim('Kaydedildi');
    }
  }, [taslakAnahtari]);

  // Gönderim sonucu (bu ekrandaki Gönder, ödeme öncesi gönderim ya da otomatik
  // tekrar): kayıtlı sepeti sunucunun güncel kalemleriyle eşitle (refresh yok).
  useEffect(
    () =>
      gonderimDinle(taslakAnahtari, (o) => {
        if (o.adisyonId != null) {
          adisyonIdRef.current = o.adisyonId;
          setAdisyonId(o.adisyonId);
        }
        // Gönderim uçarken kayıtlı satıra başka değişiklik sıraya girdi →
        // kuyruk bitince sunucudan tazele (yoksa o değişikliğin görüntüsü ezilir).
        if (o.yenile) void kuyrukBitir().then(() => router.refresh());
        else setKalemler(o.kalemler);
      }),
    [taslakAnahtari, router]
  );

  // Ekran yaşam döngüsü: açılışta hedefi bildir (gönderim nereye), yarıda kalmış
  // gönderimi tamamla. Ekrandan HER ÇIKIŞTA (← Salon, geri hareketi, başka
  // sayfa) bekleyen taslak ARKA PLANDA kaydedilir (fişsiz); sekme kapanırken keepalive.
  useEffect(() => {
    hedefAyarla(taslakAnahtari, {
      masaId: detay.masaId,
      adisyonId: detay.tip === 'gelal' ? detay.adisyonId : null,
    });
    ekranAcildi(taslakAnahtari);
    const kapaniyor = () => sayfaKapaniyor(taslakAnahtari);
    window.addEventListener('pagehide', kapaniyor);
    return () => {
      window.removeEventListener('pagehide', kapaniyor);
      ekranKapandi(taslakAnahtari);
    };
  }, [taslakAnahtari, detay.masaId, detay.tip, detay.adisyonId]);

  const pay = kisiSayisi > 0 ? optToplam / kisiSayisi : 0;

  return (
    <>
      {/* Kayıt hatası uyarısı: bir arka plan yazımı başarısız oldu. Ekranda
          görünen sepet DB'ye yazılmamış olabilir → kullanıcı "Yenile" ile
          sunucu gerçeğine eşitler. (fixed → flex akışını bozmaz.) */}
      {kayitHatasi && (
        <div className="fixed inset-x-0 top-0 z-50 flex items-center justify-center gap-3 bg-rose-600 px-4 py-2 text-center text-sm font-semibold text-white shadow-lg">
          <span>⚠ Bağlantı sorunu — son değişiklikler kaydedilemedi.</span>
          <button
            onClick={() => router.refresh()}
            className="shrink-0 rounded bg-white/20 px-3 py-1 text-xs font-bold hover:bg-white/30"
          >
            Yenile
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      {/* SOL — Menü */}
      <div className="flex min-h-0 flex-1 flex-col border-b border-slate-800 md:border-b-0 md:border-r">
        <header className="flex shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-900/60 px-4 py-3">
          {/* Çıkış BEKLETMEZ: taslak varsa ekran kapanınca arka planda gönderilir
              (ekranKapandi) — sonucu salondaki masa kartında görünür. */}
          <button
            onClick={() => {
              salonOzetiYaz();
              router.push('/adisyon');
            }}
            disabled={islem}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            {bekleyen.taslakAdet > 0 ? '← Kaydet ve çık' : '← Salon'}
          </button>
          <div className="flex items-baseline gap-2">
            <span className="text-lg font-bold">{detay.masaAd}</span>
            {detay.acilis && (
              <span className="text-xs text-slate-400">
                {gecenSure(detay.acilis, now)} açık
              </span>
            )}
          </div>
        </header>

        <div className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-b border-slate-800 px-3 py-2">
          {satistakiMenuler.length > 0 && (
            <button
              onClick={() => setAktifKat(SET_MENU_KAT)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors ${
                menuSekmesi ? 'bg-amber-300 text-slate-900' : 'text-amber-300 hover:bg-slate-800'
              }`}
            >
              Menüler
            </button>
          )}
          {gruplar.map((g) => (
            <button
              key={g.key}
              onClick={() => setAktifKat(g.key)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                !menuSekmesi && g.key === aktifGrup?.key
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              {g.baslik}
            </button>
          ))}
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
          {menuSekmesi ? (
            <SetMenuKartlari
              menuler={satistakiMenuler}
              adetler={urunAdetleri}
              onEkle={hizliMenuEkle}
              onSecerekEkle={(m) => {
                const satir = taslakDetayi(menuEkle(m, true));
                duzenleAc(satir);
                setYeniSatirId(satir.id);
              }}
            />
          ) : (
            <UrunIzgara
              urunler={aktifGrup?.urunler ?? []}
              adetler={urunAdetleri}
              onEkle={hizliEkle}
            />
          )}
        </div>

        {/* KAYDET (taslak varsa) + FİŞ GÖNDER (basılmamış fişli ürün varsa).
            Fiş yalnız ikinci butonla basılır. Menünün hemen altında. */}
        {gonderHata && (
          <div className="flex shrink-0 items-center justify-center gap-2 bg-rose-600 px-4 py-1.5 text-center text-xs font-semibold text-white">
            <span>⚠ {gonderHata}</span>
          </div>
        )}
        {gonderiliyor ? (
          <div className="flex shrink-0 items-center justify-center gap-2 border-t border-orange-400/40 bg-orange-800 px-4 py-3 text-base font-bold text-orange-200">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/80 border-t-transparent" />
            {taslak.giden?.fis ? 'Fiş gönderiliyor…' : 'Kaydediliyor…'}
          </div>
        ) : bekleyen.taslakAdet > 0 || bekleyen.fisAdet > 0 || taslak.giden ? (
          <div className="flex shrink-0 border-t border-orange-400/40">
            {bekleyen.taslakAdet > 0 || taslak.giden ? (
              <button
                type="button"
                onClick={() => void gonderBas(false)}
                className="flex flex-1 basis-0 items-center justify-center gap-2 bg-emerald-700 px-3 py-3 text-base font-bold text-white transition-colors hover:bg-emerald-600 active:bg-emerald-800"
              >
                {gonderHata ? '↻ Tekrar Kaydet' : 'Kaydet'}
                {bekleyen.taslakAdet > 0 && (
                  <span className="rounded-full bg-white/25 px-2 py-0.5 text-sm tabular-nums">
                    {bekleyen.taslakAdet}
                  </span>
                )}
              </button>
            ) : (
              // Kaydet'in yeri boş kalır, fiş butonu oraya KAYMAZ: Kaydet'e çift
              // dokunuş yanlışlıkla fiş basmasın.
              <div className="flex flex-1 basis-0 items-center justify-center bg-slate-900 px-3 py-3 text-center text-xs font-semibold text-emerald-300">
                ✓ Kaydedildi · fiş gönderilmedi
              </div>
            )}
            {bekleyen.fisAdet > 0 && (
              <button
                type="button"
                onClick={() => void gonderBas(true)}
                className="flex flex-1 basis-0 items-center justify-center gap-2 bg-orange-600 px-3 py-3 text-base font-bold text-white transition-colors hover:bg-orange-500 active:bg-orange-700"
              >
                🖨 {bekleyen.istasyonlar.join(' + ')} fişi gönder
                <span className="rounded-full bg-white/25 px-2 py-0.5 text-sm tabular-nums">
                  {bekleyen.fisAdet}
                </span>
              </button>
            )}
          </div>
        ) : (
          sonGonderim && (
            <div className="shrink-0 border-t border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-center text-xs font-semibold text-emerald-300">
              ✓ {sonGonderim}
            </div>
          )
        )}

        {/* Mobil: alt özet çubuğu — dokununca Hesap modalını açar */}
        <button
          type="button"
          onClick={() => setHesapAcik(true)}
          className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/80 px-4 py-3 text-left backdrop-blur md:hidden"
        >
          <span className="flex items-center gap-2 text-slate-200">
            <Ikon ad="fis" className="h-5 w-5 text-slate-400" />
            <span className="text-sm font-semibold">
              Hesap{kalemAdet > 0 && ` · ${kalemAdet} ürün`}
            </span>
          </span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Kalan
            </span>
            <span className="text-lg font-extrabold tabular-nums text-emerald-300">
              {para(Math.max(0, optKalan))}
            </span>
          </span>
        </button>
      </div>

      {/* SAĞ — Hesap: mobilde alttan açılan modal, masaüstünde sabit yan panel */}
      <div
        onClick={() => setHesapAcik(false)}
        className={`${
          hesapAcik ? 'flex' : 'hidden'
        } fixed inset-0 z-40 flex-col justify-end bg-black/60 md:static md:z-auto md:flex md:w-96 md:justify-stretch md:bg-transparent`}
      >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] min-h-0 w-full flex-col rounded-t-2xl bg-slate-900 shadow-2xl md:max-h-none md:flex-1 md:rounded-none md:bg-slate-900/40 md:shadow-none">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-sm font-semibold text-slate-200">Hesap</span>
            {kalemAdet > 0 && (
              <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-400">
                {kalemAdet} ürün
              </span>
            )}
            {detay.kismiOdeme && (
              <span className="truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-500/30">
                Kısmi ödeme
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {tumKalemler.length > 0 && (
              <>
                <button
                  onClick={() => setModal('mutfak')}
                  className="flex items-center gap-1.5 rounded-lg border border-orange-500/40 px-2.5 py-1.5 text-xs font-semibold text-orange-300 transition-colors hover:border-orange-400 hover:bg-orange-500/10"
                >
                  <span className="text-sm leading-none">🍢</span>
                  Mutfak
                </button>
                <button
                  onClick={() => setModal('fis')}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-500 hover:bg-slate-800 hover:text-slate-100"
                >
                  <Ikon ad="fis" className="h-4 w-4" />
                  Fiş
                </button>
              </>
            )}
            {/* Mobil: modalı kapat (masaüstünde panel sabit) */}
            <button
              onClick={() => setHesapAcik(false)}
              aria-label="Hesabı kapat"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 md:hidden"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {/* Başka cihazda bu masaya gönderilmemiş sipariş giriliyor (sinyal) */}
          {uzakAktif(uzakTaslakZamani, now) && (
            <p className="mx-1 mb-2 rounded-lg bg-sky-500/10 px-2.5 py-1.5 text-xs text-sky-200 ring-1 ring-sky-500/30">
              ✏️ Başka bir cihazda bu masaya <b>henüz kaydedilmemiş</b> sipariş giriliyor —
              hesabı kapatmadan önce garsonla teyit et.
            </p>
          )}
          {tumKalemler.length === 0 ? (
            <p className="px-2 py-8 text-center text-sm text-slate-500">
              Henüz ürün eklenmedi. Soldan seç.
            </p>
          ) : (
            <div className="space-y-3">
              {/* Taslak: bu cihazda, henüz kaydedilmedi/mutfağa gitmedi */}
              {taslakKalemler.length > 0 && (
                <div className="rounded-xl border border-dashed border-orange-400/50 bg-orange-500/5 p-1">
                  <div className="flex items-center justify-between px-2 pb-1 pt-0.5 text-[11px] font-semibold uppercase tracking-wide text-orange-300">
                    <span>🕓 Kaydedilmedi · {bekleyen.taslakAdet} ürün</span>
                    {gonderiliyor && <span className="normal-case">kaydediliyor…</span>}
                  </div>
                  <KalemGrubu
                    kalemler={taslakKalemler}
                    secili={secili}
                    onToggle={toggleSecili}
                    onAdet={seciliAdetAyarla}
                    onDuzenle={duzenleAc}
                    onSil={kalemSil}
                    gorsel={(id) => urunMap.get(id)?.image}
                    taslak
                    kilitli={kilitliTaslak}
                  />
                </div>
              )}
              <KalemGrubu
                kalemler={kendi}
                secili={secili}
                onToggle={toggleSecili}
                onAdet={seciliAdetAyarla}
                onDuzenle={duzenleAc}
                onSil={kalemSil}
                gorsel={(id) => urunMap.get(id)?.image}
              />
              {ekGruplar.map(([kaynak, ks]) => (
                <div key={kaynak}>
                  <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {kaynak}&apos;ten
                  </div>
                  <KalemGrubu
                    kalemler={ks}
                    secili={secili}
                    onToggle={toggleSecili}
                    onAdet={seciliAdetAyarla}
                    onDuzenle={duzenleAc}
                    onSil={kalemSil}
                    gorsel={(id) => urunMap.get(id)?.image}
                  />
                </div>
              ))}
            </div>
          )}

          {/* İptaller — silinen kalemlerin izi (denetim) */}
          {optIptaller.length > 0 && (
            <div className="mt-3 border-t border-slate-800 pt-2">
              <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-rose-400/70">
                İptaller ({optIptaller.length})
              </div>
              <ul className="space-y-0.5">
                {optIptaller.map((i) => (
                  <li
                    key={i.id}
                    className="flex items-center gap-2 px-2 text-xs text-slate-500"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <span className="line-through">
                        {i.urunAd}
                        {i.adet > 1 && ` ×${i.adet}`}
                      </span>
                      {i.sebep && <span className="ml-1.5 text-rose-300/70">· {i.sebep}</span>}
                    </span>
                    <span className="shrink-0 tabular-nums">{para(i.tutar)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Seçim bandı */}
        {seciliKalemler.length > 0 && (
          <div className="flex shrink-0 items-center gap-2 border-t border-sky-500/20 bg-sky-500/10 px-3 py-2 text-sm">
            <span className="text-slate-200">
              <b className="tabular-nums text-sky-300">{seciliAdet}</b> ürün
              seçili · <b className="tabular-nums">{para(seciliToplam)}</b>
            </span>
            <button
              onClick={odeKalem}
              disabled={islem}
              className="ml-auto rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-white shadow-sm transition-colors hover:bg-emerald-400 disabled:opacity-50"
            >
              Öde
            </button>
            {/* Kalem taşıma masa hedefi gerektirir — gel-al'da yok */}
            {detay.tip !== 'gelal' && (
              <button
                onClick={() => {
                  hedefleriYukle();
                  setModal('kalemTasi');
                }}
                disabled={islem}
                className="flex items-center gap-1.5 rounded-lg border border-slate-600 px-3 py-1.5 text-slate-200 transition-colors hover:bg-slate-700 disabled:opacity-50"
              >
                <Ikon ad="tasi" className="h-4 w-4" />
                Taşı
              </button>
            )}
          </div>
        )}

        {/* Toplam / KALAN + aksiyonlar */}
        <div className="shrink-0 space-y-2.5 border-t border-slate-800 bg-slate-900/60 px-3 py-3 md:space-y-3 md:px-4 md:py-3.5">
          {/* Özet satırları */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-sm text-slate-400">
              <span>Ara toplam</span>
              <span className="tabular-nums text-slate-300">{para(optToplam)}</span>
            </div>
            {hesapVar && (
              <button
                onClick={indirimAc}
                disabled={islem}
                className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-dashed border-slate-700 px-2.5 py-1.5 text-sm text-slate-300 transition-colors hover:border-rose-400/50 hover:bg-rose-500/5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex items-center gap-1.5">
                  <Ikon ad="indirim" className="h-4 w-4 text-rose-300/80" />
                  <span>İndirim</span>
                  {optIndirimDurum.tip && (
                    <span className="text-rose-300">
                      {optIndirimDurum.tip === 'yuzde'
                        ? `%${optIndirimDurum.deger}`
                        : para(optIndirimDurum.deger)}
                    </span>
                  )}
                </span>
                <span className="tabular-nums font-semibold text-rose-300">
                  {optIndirim > 0 ? `−${para(optIndirim)}` : 'Ekle +'}
                </span>
              </button>
            )}
            {detay.tahsilatToplam > 0 && (
              <div className="flex items-center justify-between text-sm text-amber-300/90">
                <span>Ödenen</span>
                <span className="tabular-nums">−{para(detay.tahsilatToplam)}</span>
              </div>
            )}
          </div>

          {/* KALAN — kahraman tutar */}
          <div
            className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${
              optKalan <= 0.001
                ? 'border-slate-700/60 bg-slate-800/40'
                : 'border-emerald-500/25 bg-linear-to-br from-emerald-500/15 to-slate-900/30'
            }`}
          >
            <span className="text-sm font-semibold uppercase tracking-wide text-slate-300">
              {optKalan <= 0.001 ? 'Ödendi' : 'Kalan'}
            </span>
            <span
              className={`text-[26px] font-extrabold leading-none tabular-nums ${
                optKalan <= 0.001 ? 'text-slate-400' : 'text-emerald-300'
              }`}
            >
              {para(Math.max(0, optKalan))}
            </span>
          </div>

          {hata && (
            <p className="rounded-lg bg-rose-500/15 px-2 py-1.5 text-center text-xs font-medium text-rose-300 ring-1 ring-rose-500/20">
              {hata}
            </p>
          )}

          {hesapVar && (
            <>
              {/* Ödeme aracı — tüm tahsilat aksiyonları bunu kullanır */}
              <div>
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Ödeme aracı
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {ODEME_ARACLARI.map((a) => {
                    const aktif = arac === a.key;
                    return (
                      <button
                        key={a.key}
                        onClick={() => setArac(a.key)}
                        aria-pressed={aktif}
                        className={`flex flex-col items-center gap-1 rounded-xl border py-2 transition-all ${
                          aktif
                            ? 'border-sky-400 bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/60'
                            : 'border-slate-700/70 bg-slate-800/40 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                        }`}
                      >
                        <Ikon ad={a.key as IkonAd} className="h-5 w-5" />
                        <span className="text-[11px] font-medium leading-none">
                          {ARAC_KISA[a.key] ?? a.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Yemek kartı markası — yalnız "Yemek" seçiliyken */}
                {arac === 'yemek' && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {YEMEK_KARTLARI.map((y) => {
                      const aktif = yemekKarti === y.key;
                      return (
                        <button
                          key={y.key}
                          onClick={() => setYemekKarti(aktif ? null : y.key)}
                          aria-pressed={aktif}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-all ${
                            aktif
                              ? 'border-sky-400 bg-sky-400/10 text-sky-300 ring-1 ring-sky-400/60'
                              : 'border-slate-700/70 bg-slate-800/40 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                          }`}
                        >
                          {y.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Aksiyonlar — Hesabı Kapat birincil, Böl/Masa ikincil */}
              <div className="space-y-2">
                <button
                  onClick={hesabiKapat}
                  disabled={islem || optKalan <= 0.001}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 disabled:shadow-none"
                >
                  <Ikon ad="kapat" className="h-4.5 w-4.5" />
                  Hesabı Kapat
                </button>
                {/* Gel-al'da masa taşı/birleştir yok → Böl tek başına tam genişlik */}
                <div
                  className={`grid gap-2 ${
                    detay.tip === 'gelal' ? 'grid-cols-1' : 'grid-cols-2'
                  }`}
                >
                  <button
                    onClick={() => {
                      setHata(null);
                      setModal('bol');
                    }}
                    disabled={islem}
                    className="flex items-center justify-center gap-2 rounded-xl border border-slate-700 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50"
                  >
                    <Ikon ad="bol" className="h-4.5 w-4.5" />
                    Böl
                  </button>
                  {detay.tip !== 'gelal' && (
                    <button
                      onClick={() => {
                        setHata(null);
                        hedefleriYukle();
                        setModal('masa');
                      }}
                      disabled={islem}
                      className="flex items-center justify-center gap-2 rounded-xl border border-slate-700 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50"
                    >
                      <Ikon ad="masa" className="h-4.5 w-4.5" />
                      Masa
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </aside>
      </div>

      {/* MODAL: Böl */}
      {modal === 'bol' && (
        <ModalKabuk baslik="Hesabı Böl" onClose={() => setModal(null)}>
          <div className="mb-3 flex gap-1">
            {(['esit', 'serbest'] as BolYontem[]).map((y) => (
              <button
                key={y}
                onClick={() => setBolYontem(y)}
                className={`flex-1 rounded-lg py-2 text-sm font-medium ${
                  bolYontem === y
                    ? 'bg-slate-100 text-slate-900'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {y === 'esit' ? 'Eşit böl' : 'Serbest tutar'}
              </button>
            ))}
          </div>

          {/* Ürün bazlı bölme: ayrı bir mod değil — hesaptan ürünleri seçince
              çıkan "Öde" bandı zaten bunu yapar. Buradan hatırlatıyoruz. */}
          <p className="mb-3 rounded-lg bg-slate-800/60 px-3 py-2 text-xs text-slate-400">
            Belirli ürünleri ayrı tahsil etmek için bu pencereyi kapat, hesaptan
            ürünleri seçip <b className="text-slate-200">Öde</b>’ye bas.
          </p>

          {bolYontem === 'esit' && (
            <div className="space-y-4 text-sm">
              <Sayac
                etiket="Kişi sayısı"
                deger={kisiSayisi}
                min={1}
                onChange={(v) => {
                  setKisiSayisi(v);
                  if (odenenPay > v) setOdenenPay(v);
                }}
              />
              <Sayac
                etiket="Kaç pay ödenecek"
                deger={odenenPay}
                min={1}
                max={kisiSayisi}
                onChange={setOdenenPay}
              />
              <div className="flex items-center justify-between rounded-lg bg-slate-800 px-3 py-2">
                <span className="text-slate-400">
                  Kişi başı {para(pay)} · tahsil
                </span>
                <b className="tabular-nums text-emerald-300">
                  {para(pay * odenenPay)}
                </b>
              </div>
              <button
                onClick={odeEsit}
                disabled={islem}
                className="w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Tahsil Et
              </button>
            </div>
          )}

          {bolYontem === 'serbest' && (
            <div className="space-y-3 text-sm">
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  inputMode="numeric"
                  value={serbestTutar}
                  onChange={(e) => setSerbestTutar(e.target.value)}
                  placeholder="Tutar (₺)"
                  className="flex-1 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2.5 tabular-nums outline-none focus:border-amber-400"
                />
                <button
                  onClick={() => setSerbestTutar(String(Math.round(Math.max(0, optKalan))))}
                  className="rounded-lg border border-slate-600 px-3 py-2.5 text-slate-300 hover:bg-slate-700"
                >
                  KALAN
                </button>
              </div>
              <button
                onClick={odeSerbest}
                disabled={islem}
                className="w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                Tahsil Et
              </button>
            </div>
          )}
        </ModalKabuk>
      )}

      {/* MODAL: Masa işlemleri (taşı / birleştir) */}
      {modal === 'masa' && (
        <ModalKabuk baslik="Masa İşlemleri" onClose={() => setModal(null)}>
          <Bolum baslik="Boş masaya taşı">
            <MasaListesi
              masalar={hedefMasalar?.filter((m) => m.durum === 'bos') ?? null}
              onSec={(m) => masaTasi(m.id)}
              bos="Boş masa yok"
            />
          </Bolum>
          <Bolum baslik="Başka masayı buraya kat (birleştir)">
            <MasaListesi
              masalar={
                hedefMasalar?.filter((m) => m.durum === 'dolu' && m.adisyonId) ?? null
              }
              onSec={(m) => m.adisyonId && birlestir(m.adisyonId)}
              bos="Dolu masa yok"
            />
          </Bolum>
        </ModalKabuk>
      )}

      {/* MODAL: Seçili kalemleri taşı */}
      {modal === 'kalemTasi' && (
        <ModalKabuk
          baslik={`${seciliAdet} ürünü taşı`}
          onClose={() => setModal(null)}
        >
          <p className="mb-3 text-sm text-slate-400">
            Hedef masa seç (dolu masaya eklenir, boş masada yeni adisyon açılır):
          </p>
          <MasaListesi
            masalar={hedefMasalar}
            onSec={(m) => kalemTasi(m.id)}
            bos="Masa yok"
            durumGoster
          />
        </ModalKabuk>
      )}

      {/* POPOVER: Sepet kalemini düzenle — adet + porsiyon + not + sil */}
      {duzenle && (() => {
        const baz = duzenleBaz(duzenle);
        const urun = urunMap.get(duzenle.urunId);
        // Menüden kalkmış üründe mevcut porsiyon ≠ tam ise seçim yine gösterilsin.
        const portionable = urun?.portionable ?? duzenle.porsiyon !== 1;
        return (
        <ModalKabuk
          baslik={duzenle.urunAd}
          onClose={duzenleVazgec}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-800 ring-1 ring-slate-700/60">
              {urun?.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={urun.image}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="text-2xl">
                  {setMenuBul(setMenuler, duzenle.urunId)?.ikon ?? (
                    <Ikon ad="yemek" className="h-6 w-6 text-slate-600" />
                  )}
                </span>
              )}
            </div>
            <div className="text-sm text-amber-300">
              {pIkram ? (
                <span className="text-emerald-300">İkram (ücretsiz)</span>
              ) : (
                <>
                  {para(porsiyonFiyat(baz, pPorsiyon))}
                  {pPorsiyon !== 1 && (
                    <span className="ml-1 text-xs text-slate-500">
                      ({pPorsiyon === 0.5 ? 'yarım' : '1,5 porsiyon'})
                    </span>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Adet */}
          <div className="mt-4 flex items-center justify-between">
            <span className="text-sm text-slate-400">Adet</span>
            <div className="flex items-center gap-3">
              <button
                onClick={() => setPAdet((a) => Math.max(1, a - 1))}
                className="h-10 w-10 rounded-lg bg-slate-800 text-xl font-bold text-slate-200 hover:bg-slate-700"
              >
                −
              </button>
              <span className="w-7 text-center text-lg font-bold tabular-nums">
                {pAdet}
              </span>
              <button
                onClick={() => setPAdet((a) => a + 1)}
                className="h-10 w-10 rounded-lg bg-sky-400 text-xl font-bold text-slate-900 hover:bg-sky-300"
              >
                +
              </button>
            </div>
          </div>

          {/* Porsiyon */}
          {portionable && (
            <div className="mt-3 grid grid-cols-3 gap-2">
              {PORSIYONLAR.map((p) => (
                <button
                  key={p}
                  onClick={() => setPPorsiyon(p)}
                  className={`flex flex-col items-center rounded-lg py-2 text-sm font-semibold ${
                    pPorsiyon === p
                      ? 'border-2 border-sky-400 bg-sky-400/10 text-sky-200'
                      : 'border border-slate-700 text-slate-300'
                  }`}
                >
                  {p === 0.5 ? '½ Yarım' : p === 1 ? 'Tam' : '1½ Porsiyon'}
                  <span className="text-[11px] font-normal tabular-nums opacity-70">
                    {para(porsiyonFiyat(baz, p))}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* İkram — ücretsiz; toplama girmez ama fişte/ekranda görünür */}
          <button
            onClick={() => setPIkram((v) => !v)}
            className={`mt-3 flex w-full items-center justify-between rounded-lg py-2 px-3 text-sm font-semibold ${
              pIkram
                ? 'border-2 border-emerald-400 bg-emerald-400/10 text-emerald-200'
                : 'border border-slate-700 text-slate-300'
            }`}
          >
            <span>🎁 İkram (ücretsiz)</span>
            <span>{pIkram ? 'Açık ✓' : 'Kapalı'}</span>
          </button>

          {/* Set menü: parçaları değiştir / çıkar / notla */}
          {pIcerik && (
            <SetMenuIcerikDuzenle
              tanim={setMenuBul(setMenuler, duzenle.urunId)}
              icerik={pIcerik}
              urunMap={urunMap}
              onChange={setPIcerik}
            />
          )}

          {/* Mutfak tercihleri — ürünün kategorisine göre gruplar (kebap/lahmacun…) */}
          <div className="mt-4 space-y-3">
            {(pIcerik ? [] : mutfakGruplari(urun?.category)).map((grup) => (
              <div key={grup.baslik}>
                <div className="mb-1.5 flex items-center gap-2 text-sm text-slate-400">
                  {grup.baslik}
                  {grup.tekli && (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      tek seç
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {grup.secenekler.map((n) => {
                    const sec = pNotlar.has(n);
                    return (
                      <button
                        key={n}
                        onClick={() => notCevir(n)}
                        className={`rounded-full px-3 py-1 text-xs font-medium ${
                          sec
                            ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/50'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {n}
                        {sec && ' ✓'}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <input
              value={pSerbest}
              onChange={(e) => setPSerbest(e.target.value)}
              placeholder="Serbest not (örn. ayran yerine kola)…"
              className="w-full rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <button
            onClick={duzenleOnayla}
            disabled={islem}
            className="mt-4 w-full rounded-xl bg-emerald-600 py-2.5 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            Kaydet · {pIkram ? 'İkram' : para(porsiyonFiyat(baz, pPorsiyon) * pAdet)}
          </button>
          <button
            onClick={duzenleSil}
            disabled={islem}
            className="mt-2 w-full rounded-xl border border-rose-500/40 py-2 text-sm font-semibold text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"
          >
            Kalemi sil
          </button>
        </ModalKabuk>
        );
      })()}

      {/* MODAL: İndirim (hesap geneli — % veya ₺) */}
      {modal === 'indirim' && (() => {
        const deger = Number(indDeger) || 0;
        const onizleme =
          indTip === 'yuzde'
            ? Math.min((optToplam * deger) / 100, optToplam)
            : Math.min(deger, optToplam);
        const gecersiz = !(deger > 0) || (indTip === 'yuzde' && deger > 100);
        return (
        <ModalKabuk baslik="İndirim" onClose={() => setModal(null)}>
          <div className="mb-3 grid grid-cols-2 gap-1">
            {(['yuzde', 'tutar'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setIndTip(t)}
                className={`rounded-lg py-2 text-sm font-semibold ${
                  indTip === t
                    ? 'bg-slate-100 text-slate-900'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                {t === 'yuzde' ? '% Yüzde' : '₺ Tutar'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="number"
              inputMode="numeric"
              autoFocus
              value={indDeger}
              onChange={(e) => setIndDeger(e.target.value)}
              placeholder={indTip === 'yuzde' ? 'Örn. 10' : 'Tutar (₺)'}
              className="flex-1 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2.5 tabular-nums outline-none focus:border-amber-400"
            />
            <span className="text-lg font-bold text-slate-400">
              {indTip === 'yuzde' ? '%' : '₺'}
            </span>
          </div>

          <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-800 px-3 py-2 text-sm">
            <span className="text-slate-400">
              Ara toplam {para(optToplam)} · indirim
            </span>
            <b className="tabular-nums text-rose-300">-{para(onizleme)}</b>
          </div>

          <button
            onClick={() => indirimUygula(indTip, deger)}
            disabled={islem || gecersiz}
            className="mt-3 w-full rounded-xl bg-emerald-600 py-2.5 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            Uygula
          </button>
          {optIndirimDurum.tip && (
            <button
              onClick={() => indirimUygula(null, 0)}
              disabled={islem}
              className="mt-2 w-full rounded-xl border border-rose-500/40 py-2 text-sm font-semibold text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"
            >
              İndirimi kaldır
            </button>
          )}
        </ModalKabuk>
        );
      })()}

      {/* MODAL: Hesap fişi (önizleme + yazdır) */}
      {modal === 'fis' && (
        <ModalKabuk baslik="Hesap Fişi" onClose={() => setModal(null)}>
          <div className="flex flex-col items-center gap-3">
            <AdisyonFis detay={fisDetay} />
            <button
              onClick={() => window.print()}
              className="w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-500"
            >
              🖨 Yazdır
            </button>
          </div>
        </ModalKabuk>
      )}

      {/* MODAL: Mutfak fişi (istasyona göre bölünmüş — fiyatsız, pişirme tercihli) */}
      {modal === 'mutfak' && (
        <ModalKabuk baslik="Mutfak Fişi" onClose={() => setModal(null)}>
          <div className="flex flex-col items-center gap-3">
            <MutfakFisi
              detay={fisDetay}
              kategoriBul={(urunId) => urunMap.get(urunId)?.category}
            />
            <button
              onClick={() => window.print()}
              className="w-full rounded-lg bg-orange-600 py-2.5 font-semibold text-white hover:bg-orange-500"
            >
              🖨 Mutfağa Bas
            </button>
          </div>
        </ModalKabuk>
      )}
      </div>
    </>
  );
}

function KalemGrubu({
  kalemler,
  secili,
  onToggle,
  onAdet,
  onDuzenle,
  onSil,
  gorsel,
  taslak = false,
  kilitli,
}: {
  kalemler: KalemDetay[];
  secili: ReadonlyMap<number, number>; // satır id → seçilen adet
  onToggle: (id: number) => void;
  onAdet: (id: number, adet: number) => void;
  onDuzenle: (k: KalemDetay) => void;
  onSil: (k: KalemDetay) => void;
  gorsel: (urunId: string) => string | undefined;
  taslak?: boolean; // gönderilmemiş satırlar: ödemeye seçilemez
  kilitli?: ReadonlySet<number>; // şu an gönderilen (düzenlenemez) satırlar
}) {
  return (
    <ul className="space-y-1">
      {kalemler.map((k) => {
        const odendi = k.durum === 'odendi';
        const resim = gorsel(k.urunId);
        const ucuyor = kilitli?.has(k.id) ?? false;
        const sec = secili.get(k.id);
        const secAdet = sec ? Math.min(sec, k.adet) : 0;
        return (
          <li
            key={k.id}
            className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${
              odendi ? 'opacity-50' : 'hover:bg-slate-800/50'
            }`}
          >
            {odendi ? (
              <span className="w-4 shrink-0 text-center text-[10px] text-emerald-400">
                ✓
              </span>
            ) : k.ikram ? (
              // İkram ücretsiz — ödemeye seçilemez
              <span className="w-4 shrink-0 text-center text-[11px]">🎁</span>
            ) : taslak ? (
              // Taslak — önce gönderilmeli (ödeme zaten öncesinde gönderir)
              <span className="flex w-4 shrink-0 justify-center">
                <span className="h-2 w-2 rounded-full bg-orange-400" />
              </span>
            ) : (
              <input
                type="checkbox"
                checked={secAdet > 0}
                onChange={() => onToggle(k.id)}
                className="h-4 w-4 shrink-0 accent-emerald-500"
              />
            )}
            {/* Küçük ürün görseli */}
            <div className="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-slate-800 ring-1 ring-slate-700/60">
              {resim ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resim}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-slate-600">
                  <Ikon ad="yemek" className="h-4 w-4" />
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDuzenle(k)}
              disabled={odendi || ucuyor}
              className="flex min-w-0 flex-1 flex-col text-left enabled:cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <span className={`truncate ${odendi ? 'line-through' : ''}`}>
                  {k.urunAd}
                </span>
                {porsiyonRozet(k.porsiyon) && (
                  <span className="shrink-0 rounded bg-amber-500/20 px-1 text-[10px] font-bold text-amber-300">
                    {porsiyonRozet(k.porsiyon)}
                  </span>
                )}
                {k.ikram && (
                  <span className="shrink-0 rounded bg-emerald-500/20 px-1 text-[10px] font-bold text-emerald-300">
                    İkram
                  </span>
                )}
                {k.adet > 1 && (
                  <span className="shrink-0 text-slate-400">×{k.adet}</span>
                )}
              </span>
              {k.menuIcerik && (
                <span className="text-[11px] leading-snug text-slate-400">
                  {icerikOzeti(k.menuIcerik)}
                </span>
              )}
              {k.not && (
                <span className="truncate text-[11px] text-amber-300/80">
                  {k.not}
                </span>
              )}
            </button>
            {/* Çok adetli satır seçiliyse: kaçı ödenecek/taşınacak (– 1/4 +).
                Ortadaki sayıya dokunmak "tamamı" ↔ "1" arasında geçer. */}
            {secAdet > 0 && k.adet > 1 && (
              <span className="flex shrink-0 items-center rounded-lg bg-sky-500/15 ring-1 ring-sky-500/40">
                <button
                  type="button"
                  onClick={() => onAdet(k.id, secAdet - 1)}
                  disabled={secAdet <= 1}
                  aria-label="Bir azalt"
                  className="flex h-8 w-8 items-center justify-center text-lg font-bold text-sky-200 disabled:opacity-30"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => onAdet(k.id, secAdet === k.adet ? 1 : k.adet)}
                  title={secAdet === k.adet ? '1 tane seç' : 'Tamamını seç'}
                  className="min-w-10 text-center text-xs font-bold tabular-nums text-sky-100"
                >
                  {secAdet}/{k.adet}
                </button>
                <button
                  type="button"
                  onClick={() => onAdet(k.id, secAdet + 1)}
                  disabled={secAdet >= k.adet}
                  aria-label="Bir artır"
                  className="flex h-8 w-8 items-center justify-center text-lg font-bold text-sky-200 disabled:opacity-30"
                >
                  +
                </button>
              </span>
            )}
            <span
              className={`shrink-0 tabular-nums ${
                k.ikram ? 'text-emerald-300' : 'text-slate-200'
              }`}
            >
              {k.ikram ? '₺0' : para(k.birimFiyat * k.adet)}
            </span>
            {ucuyor ? (
              <span className="flex h-7 w-7 shrink-0 items-center justify-center" title="Kaydediliyor">
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-orange-300 border-t-transparent" />
              </span>
            ) : !odendi && (
              <button
                type="button"
                onClick={() => onSil(k)}
                aria-label="Kalemi sil"
                title="Kalemi sil"
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
              >
                ✕
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ModalKabuk({
  baslik,
  onClose,
  children,
}: {
  baslik: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-md overflow-auto rounded-t-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold">{baslik}</h2>
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-slate-400 hover:bg-slate-800"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Bolum({
  baslik,
  children,
}: {
  baslik: string;
  children: ReactNode;
}) {
  return (
    <div className="mb-4 last:mb-0">
      <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
        {baslik}
      </div>
      {children}
    </div>
  );
}

function MasaListesi({
  masalar,
  onSec,
  bos,
  durumGoster,
}: {
  masalar: HedefMasa[] | null; // null = henüz yükleniyor
  onSec: (m: HedefMasa) => void;
  bos: string;
  durumGoster?: boolean;
}) {
  if (masalar === null) {
    return <p className="px-1 py-2 text-sm text-slate-500">Masalar yükleniyor…</p>;
  }
  if (masalar.length === 0) {
    return <p className="px-1 py-2 text-sm text-slate-500">{bos}</p>;
  }
  return (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
      {masalar.map((m) => (
        <button
          key={m.id}
          onClick={() => onSec(m)}
          className={`rounded-lg border px-2 py-2 text-sm font-medium ${
            m.durum === 'dolu'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-100'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-100'
          } hover:brightness-125`}
        >
          {m.ad}
          {durumGoster && (
            <span className="block text-[10px] opacity-60">
              {m.durum === 'dolu' ? 'dolu' : 'boş'}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

function Sayac({
  etiket,
  deger,
  min = 1,
  max = 99,
  onChange,
}: {
  etiket: string;
  deger: number;
  min?: number;
  max?: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-slate-300">{etiket}</span>
      <div className="flex items-center gap-3">
        <button
          onClick={() => onChange(Math.max(min, deger - 1))}
          className="h-9 w-9 rounded-lg bg-slate-800 text-lg font-bold text-slate-200 hover:bg-slate-700"
        >
          −
        </button>
        <span className="w-6 text-center text-lg font-bold tabular-nums">
          {deger}
        </span>
        <button
          onClick={() => onChange(Math.min(max, deger + 1))}
          className="h-9 w-9 rounded-lg bg-slate-800 text-lg font-bold text-slate-200 hover:bg-slate-700"
        >
          +
        </button>
      </div>
    </div>
  );
}
