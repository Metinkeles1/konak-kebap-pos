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
import { Ikon, type IkonAd } from '@/components/PosIkon';

type Modal = null | 'bol' | 'masa' | 'kalemTasi' | 'fis' | 'mutfak' | 'indirim' | 'gonderUyari';
// Ürün bazlı bölme zaten "hesaptan seç + Öde" ile yapılır; Böl modalı yalnızca
// modal gerektiren iki yöntem içindir.
type BolYontem = 'esit' | 'serbest';

// Ödeme aracı seçicide dar sütuna sığan kısa etiketler.
const ARAC_KISA: Record<string, string> = { yemek: 'Yemek' };

// Optimistik kalem güncellemeleri (ekle / düzenle / sil) — hesaba ANINDA yansır.
type OptAksiyon =
  | { tip: 'ekle'; kalem: KalemDetay }
  | { tip: 'guncelle'; id: number; veri: Partial<KalemDetay> }
  | { tip: 'sil'; id: number };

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
}: {
  detay: AdisyonDetay;
  gruplar: UrunGrubu[];
  // Fiş basan istasyonlar (paket sistemi → Ayarlar → İstasyonlar), örn. Fırın.
  // Bunlara giden ürünler "Gönder" ile o istasyonun yazıcısından basılır.
  fisIstasyonlari: FisIstasyonu[];
}) {
  const router = useRouter();
  const now = useNow(20000);
  const [adisyonId, setAdisyonId] = useState<number | null>(detay.adisyonId);

  // Adisyon kapanınca (tamamı ödendi) salona dön — snapshot'ta masayı BOŞ işaretle
  // ki dönüşte eski dolu hali görünmesin (taze veri arkada teyit eder).
  const donSalonaBos = useCallback(() => {
    if (detay.masaId != null) snapshotMasaGuncelle(detay.masaId, null);
    router.push('/adisyon');
  }, [detay.masaId, router]);
  const [aktifKat, setAktifKat] = useState<string>(gruplar[0]?.key ?? '');
  const [secili, setSecili] = useState<Set<number>>(new Set());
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
  const [pAdet, setPAdet] = useState(1);
  const [pPorsiyon, setPPorsiyon] = useState<Porsiyon>(1);
  const [pIkram, setPIkram] = useState(false);
  const [pNotlar, setPNotlar] = useState<Set<string>>(new Set());
  const [pSerbest, setPSerbest] = useState('');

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

  // SEPET ARTIK İSTEMCİDE SAHİPLENİLİR (client-authoritative): dokunuş local
  // state'i ANINDA ve KALICI günceller (geri alma/titreme yok); kayıt arka
  // planda gider. router.refresh BEKLENMEDİĞİ için masalar arası geçiş anlıktır.
  // Bir arka plan yazımı başarısız olursa kayitHatasi banner'ı kullanıcıyı
  // uyarır (sessiz tutarsızlık olmaz); "Yenile" sunucu gerçeğiyle eşitler.
  const [optimistikKalemler, setKalemler] = useState<KalemDetay[]>(detay.kalemler);
  const optimistikUygula = useCallback((a: OptAksiyon) => {
    setKalemler((state) => {
      switch (a.tip) {
        case 'ekle':
          return [...state, a.kalem];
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

  // hizliEkle'nin kimliğini sabit tutabilmek için sepeti ref'ten okuruz (yoksa
  // her sepet değişiminde callback kimliği değişir, ürün ızgarası memo'su bozulur).
  // Ref'leri effect'te senkronlarız; gerçek (parmak) dokunuşlar arası effect çalışır.
  // kayitHatasiRef ayrıca kayitBasarisiz()'da ANINDA yazılır → drain sonrası okunur.
  const kalemlerRef = useRef(optimistikKalemler);
  const adisyonIdRef = useRef(adisyonId);
  useEffect(() => {
    kalemlerRef.current = optimistikKalemler;
    adisyonIdRef.current = adisyonId;
    kayitHatasiRef.current = kayitHatasi;
  });

  // Optimistik (henüz kaydedilmemiş) satırlar için MONOTON azalan geçici id.
  // -Date.now() yerine sayaç: aynı milisaniyede iki ürün eklense de çakışmaz.
  const geciciIdRef = useRef(-1);

  // Geçici id → sunucunun verdiği gerçek id. Geçici id yerel state'te HİÇ
  // değiştirilmez: değişseydi React satırı (key) yeniden kurar, görsel yeniden
  // yüklenir ve satır "kaydedilince canlanır" gibi titrerdi. Bunun yerine id
  // yalnızca AĞA GİDERKEN çözülür. Tüm kalem yazımları tek FIFO kuyrukta
  // olduğundan, geçici satıra ait düzenle/sil/öde işi kuyrukta sırası gelince
  // onu oluşturan ekleme çoktan bitmiş ve eşleme yazılmış olur → kaydı süren
  // satır da beklemeden düzenlenebilir/silinebilir/seçilebilir.
  const gercekIdRef = useRef(new Map<number, number>());
  // Ağa gönderilecek id. null = geçici satırın eklemesi başarısız oldu (banner
  // zaten gösterildi) → bağımlı istek gönderilmez.
  const idCoz = useCallback(
    (id: number): number | null => (id > 0 ? id : gercekIdRef.current.get(id) ?? null),
    []
  );
  // Toplu id çözümü (ödeme / kalem taşıma). Kuyruk boşaldıktan SONRA çağrılır.
  const gercekIdler = useCallback(
    (ids: number[]) => ids.map(idCoz).filter((id): id is number => id != null),
    [idCoz]
  );

  // Optimistik toplam / KALAN (anında güncellensin). İkram toplama girmez;
  // indirim toplamdan düşer (yüzdeyse optimistik toplam üstünden anlık kayar).
  const optToplam = optimistikKalemler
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
  const kalemAdet = optimistikKalemler.reduce((s, k) => s + k.adet, 0);

  // Fiş, ekrandaki OPTİMİSTİK sepeti göstersin (eski sunucu detayını değil) — yeni
  // eklenen ürünler anında fişe yansısın. "Ödenen" optKalan ile tutarlı türetilir.
  const fisOdenen = optKalemOdenen + detay.odenenTutar + optEkstraOdenen;
  const fisDetay: AdisyonDetay = {
    ...detay,
    kalemler: optimistikKalemler,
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
    for (const k of optimistikKalemler) m[k.urunId] = (m[k.urunId] ?? 0) + k.adet;
    return m;
  }, [optimistikKalemler]);

  // ← Salon'a dönmeden ÖNCE: bu masanın güncel tutarını salon snapshot'ına yaz
  // ki dönüşte eski tutar "flash"ı olmasın; masa da kısa parlar (dolu ise).
  const salonOzetiYaz = useCallback(() => {
    if (detay.masaId == null) return; // gel-al → salonda masa yok
    const ozet: AdisyonOzet | null =
      adisyonId != null
        ? {
            id: adisyonId,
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

  const seciliKalemler = optimistikKalemler.filter(
    (k) => secili.has(k.id) && k.durum === 'acik'
  );
  const seciliToplam = seciliKalemler.reduce(
    (s, k) => s + k.birimFiyat * k.adet,
    0
  );

  function toggleSecili(id: number) {
    setSecili((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  // TÜM kalem mutasyonlarını (ekle/güncelle/sil) tek bir FIFO kuyruğa alır.
  // Neden: sunucu sade satırı "adet + 1" ile atomik birleştirir; istekler
  // kullanıcı sırasıyla gitmezse yarış olur. Klasik hata: 5 hızlı dokunuştan
  // sonra adet 4'e düşürülür ama HÂLÂ uçuşta olan ekleme istekleri sunucuda
  // adedi tekrar artırıp düşürmeyi ezer ("4'e düşüremiyorum"). Hepsini aynı
  // kuyruğa alınca düşürme, eklemelerden SONRA gider ve son söz kullanıcınındır.
  // Optimistik UI yine ANINDA güncellenir; ağ sırası arkada korunur.
  const ekleKuyrukRef = useRef<Promise<void>>(Promise.resolve());
  // Bir mutasyonu kuyruğun sonuna ekler; önceki bitmeden başlamaz.
  const kuyrukla = useCallback((fn: () => Promise<void>): Promise<void> => {
    const p = ekleKuyrukRef.current.catch(() => {}).then(fn);
    ekleKuyrukRef.current = p.catch(() => {});
    return p;
  }, []);

  // Bekleyen TÜM kalem yazımları bitene kadar bekler. Ödeme / masa-taşı / kalem-taşı
  // / birleştir / salona-dön ÖNCESİ çağrılır → sunucu hep TAM kalem setini görür,
  // böylece "hesabı erken kapatma" yüzünden sipariş İKİYE bölünmez. Drain sırasında
  // yeni iş eklenirse (ref değişirse) onu da bekler.
  const kuyrukBitir = useCallback(async () => {
    let p: Promise<void>;
    do {
      p = ekleKuyrukRef.current;
      await p.catch(() => {});
    } while (p !== ekleKuyrukRef.current);
  }, []);

  // Ürüne dokun → ANINDA sepete (optimistik). Aynı sade ürüne tekrar dokunulursa
  // yeni satır yerine adet artar; gerçek adet artışını sunucu atomik yapar.
  const hizliEkle = useCallback((urun: Urun) => {
    if (!urun.available) return;
    setHata(null);
    // Sade satır = yarımsız/notsuz/ikramsız/açık/kendi. Optimistikte id'si ne
    // olursa olsun (henüz kaydedilmemiş geçici satır dahil) eşleştir.
    const mevcut = kalemlerRef.current.find(
      (k) =>
        k.urunId === urun.id &&
        k.porsiyon === 1 &&
        !k.ikram &&
        !k.not &&
        k.durum === 'acik' &&
        !k.kaynakMasa
    );

    const geciciId = geciciIdRef.current--;
    // Local sepet ANINDA ve KALICI güncellenir (sahibi istemci).
    if (mevcut) {
      optimistikUygula({
        tip: 'guncelle',
        id: mevcut.id,
        // Özellik öncesi satır (null): eski adet basılmış sayılır → yeni dokunuş
        // fark olarak "Gönder"e düşer (sunucu aynısını yapar, bkz. /api/kalem).
        veri: {
          adet: mevcut.adet + 1,
          ...(mevcut.gonderilenAdet === null ? { gonderilenAdet: mevcut.adet } : {}),
        },
      });
    } else {
      optimistikUygula({
        tip: 'ekle',
        kalem: {
          id: geciciId,
          urunId: urun.id,
          urunAd: urun.name,
          birimFiyat: urun.price,
          adet: 1,
          porsiyon: 1,
          ikram: false,
          durum: 'acik',
          kaynakMasa: null,
          not: null,
          gonderilenAdet: 0,
        },
      });
    }

    // Kayıt ARKA PLANDA, sırayla: her zaman create — sunucu aynı sade satırı
    // bulup adedini ATOMİK artırır. Başarısızsa banner uyarır (refresh YOK).
    // Açık adisyon yoksa (boş masa / sunucuda kapanmış) masaId gönderilir;
    // sunucu adisyonu AYNI transaction'da açar → ilk ürün de tek ağ turu.
    kuyrukla(async () => {
      try {
        const aid = adisyonIdRef.current;
        const res = await fetch('/api/kalem', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ...(aid ? { adisyonId: aid } : { masaId: detay.masaId }),
            urunId: urun.id,
            urunAd: urun.name,
            birimFiyat: urun.price,
            adet: 1,
            porsiyon: 1,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = await res.json().catch(() => ({}));
        if (typeof j?.adisyonId === 'number' && adisyonIdRef.current !== j.adisyonId) {
          adisyonIdRef.current = j.adisyonId;
          setAdisyonId(j.adisyonId);
        }
        // Geçici → gerçek id eşlemesi (yerel satır id'si DEĞİŞMEZ, bkz. gercekIdRef).
        if (!mevcut && typeof j?.kalemId === 'number') {
          gercekIdRef.current.set(geciciId, j.kalemId);
        }
      } catch {
        kayitBasarisiz();
      }
    });
  }, [detay.masaId, kuyrukla, optimistikUygula, kayitBasarisiz]);

  // Sepet kalemine dokun → o kalemi düzenle (adet / porsiyon / not). Ödenmiş kalem
  // düzenlenemez. Kaydı süren (geçici id'li) satır da düzenlenir: istek kuyrukta
  // eklemeden SONRA gider ve id'yi o an çözer (idCoz).
  function duzenleAc(k: KalemDetay) {
    if (k.durum !== 'acik') return;
    setDuzenle(k);
    setPAdet(k.adet);
    setPPorsiyon(k.porsiyon as Porsiyon);
    setPIkram(k.ikram);
    const { notlar, serbest } = notAyikla(k.not);
    setPNotlar(notlar);
    setPSerbest(serbest);
  }

  function duzenleOnayla() {
    const k = duzenle;
    if (!k) return;
    const baz = tamFiyat(k.birimFiyat, k.porsiyon); // satırın tam porsiyon (kilitli) fiyatı
    const notlar = [...pNotlar];
    if (pSerbest.trim()) notlar.push(pSerbest.trim());
    const not = notlar.join(', ') || null;

    setDuzenle(null);
    setHata(null);
    // Local ANINDA güncellenir; kayıt arka planda (kuyrukta).
    // Fişli istasyonda basılmış adet: sunucuyla AYNI kural (İPTAL/DEĞİŞİKLİK fişi
    // sunucuda basılır; burada yalnız "gönderilmemiş" sayacı doğru kalsın).
    const karar = fisIstasyonuBul(fisIstasyonlari, k.urunId, urunMap.get(k.urunId)?.category)
      ? duzenlemeBasimKarari(k, { adet: pAdet, porsiyon: pPorsiyon, not })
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
        ...(karar ? { gonderilenAdet: karar.gonderilenAdet } : {}),
      },
    });
    // Kuyruğa al: uçuşta olan ekleme istekleri bitmeden gitmesin, yoksa
    // sunucu adedi tekrar artırıp bu düşürmeyi ezer ("4'e düşüremiyorum").
    kuyrukla(async () => {
      try {
        const kalemId = idCoz(k.id);
        if (kalemId == null) return; // eklemesi başarısız → banner zaten açık
        const r = await fetch('/api/kalem/guncelle', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kalemId,
            birimFiyat: baz,
            adet: pAdet,
            porsiyon: pPorsiyon,
            ikram: pIkram,
            not,
          }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        // Bu güncelleme adisyonu kapattıysa (ör. tek kalem ikram → kalan 0) salona dön.
        if ((await r.json().catch(() => ({})))?.kapandi) {
          // Adisyon (boşaldığı/sıfırlandığı için) sunucuda kapandı: kullanıcıyı
          // SALONA ATMA — kendisi "← Salon"a basana dek ekranda kalsın. Yeni ürün
          // eklenirse sunucu (masaId ile) taze adisyon açsın diye id'yi sıfırla.
          setAdisyonId(null);
          adisyonIdRef.current = null;
        }
      } catch {
        kayitBasarisiz();
      }
    });
  }

  // İndirim modalını mevcut değerle aç
  function indirimAc() {
    setIndTip(optIndirimDurum.tip === 'tutar' ? 'tutar' : 'yuzde');
    setIndDeger(optIndirimDurum.tip ? String(optIndirimDurum.deger) : '');
    setHata(null);
    setModal('indirim');
  }

  // Hesap geneli indirim uygula / kaldır
  function indirimUygula(tip: 'yuzde' | 'tutar' | null, deger: number) {
    if (!adisyonId) return;
    setModal(null);
    setHata(null);
    // Sepetteki indirim satırı ANINDA güncellensin (kaldırınca tip=null).
    indirimDurumAyarla({ tip, deger: tip ? deger : 0 });
    void (async () => {
      try {
        const r = await fetch('/api/adisyon/indirim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ adisyonId, tip, deger }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if ((await r.json().catch(() => ({})))?.kapandi) {
          // Adisyon (boşaldığı/sıfırlandığı için) sunucuda kapandı: kullanıcıyı
          // SALONA ATMA — kendisi "← Salon"a basana dek ekranda kalsın. Yeni ürün
          // eklenirse sunucu (masaId ile) taze adisyon açsın diye id'yi sıfırla.
          setAdisyonId(null);
          adisyonIdRef.current = null;
        }
      } catch {
        kayitBasarisiz();
      }
    })();
  }

  // Kalemi sil (sepet satırındaki × ve düzenleme popover'ı bunu kullanır).
  // Ödenmiş kalem silinemez; kaydı süren satır silinebilir (id kuyrukta çözülür).
  function kalemSil(k: KalemDetay) {
    if (k.durum !== 'acik') return;
    setHata(null);
    // Local'den ANINDA kalk + İptaller listesine düş.
    optimistikUygula({ tip: 'sil', id: k.id });
    iptalEkle({
      id: -Date.now(),
      urunAd: k.urunAd,
      adet: k.adet,
      tutar: k.ikram ? 0 : k.birimFiyat * k.adet,
      zaman: new Date().toISOString(),
    });
    // Kuyruğa al: uçuştaki eklemelerle yarışmasın (sıra korunsun).
    kuyrukla(async () => {
      try {
        const kalemId = idCoz(k.id);
        if (kalemId == null) return; // eklemesi başarısız → banner zaten açık
        const r = await fetch('/api/kalem/guncelle', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kalemId, sil: true }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if ((await r.json().catch(() => ({})))?.kapandi) {
          // Adisyon (boşaldığı/sıfırlandığı için) sunucuda kapandı: kullanıcıyı
          // SALONA ATMA — kendisi "← Salon"a basana dek ekranda kalsın. Yeni ürün
          // eklenirse sunucu (masaId ile) taze adisyon açsın diye id'yi sıfırla.
          setAdisyonId(null);
          adisyonIdRef.current = null;
        }
      } catch {
        kayitBasarisiz();
      }
    });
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

  // Ortak POST + sonrası
  // body fonksiyon olabilir: kuyruk boşaldıktan SONRA değerlendirilir (geçici
  // kalem id'leri ancak o an gerçek id'ye çözülebilir).
  async function api(
    path: string,
    body: object | (() => object),
    sonra: (j: { kapandi?: boolean; hedefMasaId?: number }) => void
  ) {
    setIslem(true);
    setHata(null);
    try {
      // Önce bekleyen kalem yazımları bitsin → taşıma/birleştirme TAM kalem setiyle.
      await kuyrukBitir();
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
      setSecili(new Set());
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
    body: object | (() => object), // fonksiyonsa kuyruk boşaldıktan sonra değerlendirilir
    optimistik: () => void,
    hepKapanir = false
  ) {
    setHata(null);
    setModal(null);
    setSecili(new Set());
    void (async () => {
      setIslem(true);
      try {
        // KRİTİK: ödeme/kapatma öncesi bekleyen kalem yazımlarını bitir. Aksi halde
        // sunucu hesabı EKSİK kalemle hesaplayıp kısmi kapatır → sipariş ikiye bölünür.
        await kuyrukBitir();
        if (kayitHatasiRef.current) {
          setHata('Bazı ürünler kaydedilemedi — üstteki "Yenile" ile eşitle, sonra tekrar dene.');
          return;
        }
        optimistik(); // KALAN'ı anında düş (kalemler artık sunucuda kesin)
        const res = await fetch(path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(typeof body === 'function' ? body() : body),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          setHata(j?.error ?? 'İşlem başarısız');
          router.refresh(); // optimistik ödemeyi sunucu gerçeğine geri çek
          return;
        }
        // Hesap kapandı → salona dön; gönderilmemiş fişli ürün varsa önce uyar (gel-al'da
        // önce ödeme alınıp sonra gönderilebilir — kapalı adisyonun fişi de basılır).
        if (hepKapanir || j?.kapandi) cikisIste(donSalonaBos);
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

  const hesabiKapat = () => {
    if (!adisyonId || optKalan <= 0.001) return;
    const kalan = optKalan;
    odemeIste('/api/odeme/tam', { adisyonId, arac, aracDetay }, () => ekstraOdenenEkle(kalan), true);
  };

  const odeKalem = () => {
    if (!adisyonId || secili.size === 0) return;
    const ids = [...secili];
    // kalemIds kuyruk boşalınca çözülür (seçimde kaydı süren satır olabilir).
    odemeIste('/api/odeme/kalem', () => ({ adisyonId, kalemIds: gercekIdler(ids), arac, aracDetay }), () =>
      ids.forEach((id) =>
        optimistikUygula({ tip: 'guncelle', id, veri: { durum: 'odendi' } })
      )
    );
  };

  const odeEsit = () => {
    if (!adisyonId) return;
    const tutar = (optToplam / Math.max(1, kisiSayisi)) * odenenPay;
    odemeIste('/api/odeme/esit', { adisyonId, kisiSayisi, odenenPay, arac, aracDetay }, () =>
      ekstraOdenenEkle(tutar)
    );
  };

  const odeSerbest = () => {
    const tutar = Number(serbestTutar);
    if (!adisyonId || !(tutar > 0)) {
      setHata('Geçerli bir tutar gir');
      return;
    }
    setSerbestTutar('');
    odemeIste('/api/odeme/serbest', { adisyonId, tutar, arac, aracDetay }, () =>
      ekstraOdenenEkle(tutar)
    );
  };

  const masaTasi = (hedefMasaId: number) =>
    adisyonId &&
    api('/api/masa/tasi', { adisyonId, hedefMasaId }, () =>
      router.push(`/adisyon/masa/${hedefMasaId}`)
    );

  const birlestir = (kaynakAdisyonId: number) =>
    adisyonId &&
    api(
      '/api/masa/birlestir',
      { kaynakAdisyonId, hedefAdisyonId: adisyonId },
      () => router.refresh()
    );

  const kalemTasi = (hedefMasaId: number) => {
    const ids = [...secili];
    // kalemIds kuyruk boşalınca çözülür (seçimde kaydı süren satır olabilir).
    return api('/api/kalem/tasi', () => ({ kalemIds: gercekIdler(ids), hedefMasaId }), () =>
      router.refresh()
    );
  };

  // --- MUTFAĞA GÖNDER (fişli istasyon yazıcısı, örn. Fırın) -------------------
  // Ürün eklemek her dokunuşta kaydolur ama fiş YALNIZ burada basılır: sunucu
  // her satırın gönderilmemiş adedini (adet − gonderilenAdet) istasyon başına
  // tek fişte yazıcı kuyruğuna koyar. Sonradan eklenenler "EK SİPARİŞ" fişiyle
  // yalnız farkı basar → aynı ürün iki kez basılmaz.
  const istasyonu = useCallback(
    (k: KalemDetay) => fisIstasyonuBul(fisIstasyonlari, k.urunId, urunMap.get(k.urunId)?.category),
    [fisIstasyonlari, urunMap]
  );
  const fisliMi = useCallback((k: KalemDetay) => istasyonu(k) !== null, [istasyonu]);
  const bekleyenFis = useMemo(() => {
    let adet = 0;
    const istasyonlar = new Set<string>();
    for (const k of optimistikKalemler) {
      const ist = istasyonu(k);
      const n = ist ? gonderilmemisAdet(k) : 0;
      if (n > 0) {
        adet += n;
        istasyonlar.add(ist!.ad);
      }
    }
    return { adet, istasyonlar: [...istasyonlar] };
  }, [optimistikKalemler, istasyonu]);
  // Bu ekranda bir şey gönderildi mi (✓ rozeti için).
  const [sonGonderim, setSonGonderim] = useState<string | null>(null);
  // Gönderim hatası — Gönder çubuğunda görünür (mobilde Hesap kapalıyken de).
  const [gonderHata, setGonderHata] = useState<string | null>(null);

  // Gönder isteği de kalem KUYRUĞUNA girer: kendinden önce dokunulan ürünler
  // sunucuya yazılmış olur, sonra dokunulanlar bu fişe girmez — ekrandaki
  // "gönderilmemiş" sayaç sunucuyla birebir kalır. Ekran ANINDA "gönderildi" olur.
  // true = gönderildi (veya gönderilecek bir şey yoktu).
  const mutfagaGonder = useCallback((): Promise<boolean> => {
    const isaretli = kalemlerRef.current
      .filter((k) => fisliMi(k) && gonderilmemisAdet(k) > 0)
      .map((k) => ({ id: k.id, onceki: k.gonderilenAdet, adet: k.adet }));
    if (isaretli.length === 0) return Promise.resolve(true);
    setGonderHata(null);
    for (const x of isaretli) {
      optimistikUygula({ tip: 'guncelle', id: x.id, veri: { gonderilenAdet: x.adet } });
    }
    const geriAl = () => {
      for (const x of isaretli) {
        optimistikUygula({ tip: 'guncelle', id: x.id, veri: { gonderilenAdet: x.onceki } });
      }
    };
    let basarili = false;
    return kuyrukla(async () => {
      try {
        const aid = adisyonIdRef.current;
        if (aid == null || kayitHatasiRef.current) throw new Error('kayıt yok');
        const r = await fetch('/api/mutfak/gonder', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ adisyonId: aid }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = (await r.json().catch(() => ({}))) as {
          basilan?: { istasyon: string; adet: number }[];
        };
        const b = j.basilan ?? [];
        setSonGonderim(
          b.length ? b.map((x) => `${x.istasyon}: ${x.adet} ürün`).join(' · ') : 'Gönderildi'
        );
        basarili = true;
      } catch {
        geriAl();
        setGonderHata('Mutfağa gönderilemedi — bağlantıyı kontrol edip tekrar Gönder\'e bas.');
      }
    }).then(() => basarili);
  }, [fisliMi, kuyrukla, optimistikUygula]);

  // Masadan çıkarken gönderilmemiş fişli ürün varsa uyar (unutulan sipariş olmasın).
  // devam: kullanıcı "Göndermeden çık" / "Gönder ve çık" deyince yapılacak gezinme.
  const cikisDevamRef = useRef<(() => void) | null>(null);
  const cikisIste = useCallback(
    (devam: () => void) => {
      const bekleyen = kalemlerRef.current.some((k) => fisliMi(k) && gonderilmemisAdet(k) > 0);
      if (!bekleyen) return devam();
      cikisDevamRef.current = devam;
      setModal('gonderUyari');
    },
    [fisliMi]
  );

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
          <button
            onClick={async () => {
              // Ayrılmadan önce bekleyen kalem yazımlarını bitir; bir şey kaydedilemediyse
              // ekranda kal ki uyarı banner'ı görünsün (sessiz veri kaybı olmasın).
              await kuyrukBitir();
              if (kayitHatasiRef.current) return;
              cikisIste(() => {
                salonOzetiYaz();
                router.push('/adisyon');
              });
            }}
            disabled={islem}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
          >
            ← Salon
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
          {gruplar.map((g) => (
            <button
              key={g.key}
              onClick={() => setAktifKat(g.key)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
                g.key === aktifKat
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              {g.baslik}
            </button>
          ))}
        </div>

        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
          <UrunIzgara
            urunler={aktifGrup?.urunler ?? []}
            adetler={urunAdetleri}
            onEkle={hizliEkle}
          />
        </div>

        {/* Mutfağa Gönder — fişli istasyona (Fırın yazıcısı) gidecek, henüz
            basılmamış ürün varsa görünür. Tüm ekranlarda menünün hemen altında. */}
        {gonderHata && (
          <div className="shrink-0 bg-rose-600 px-4 py-1.5 text-center text-xs font-semibold text-white">
            ⚠ {gonderHata}
          </div>
        )}
        {bekleyenFis.adet > 0 ? (
          <button
            type="button"
            onClick={() => void mutfagaGonder()}
            className="flex shrink-0 items-center justify-center gap-2 border-t border-orange-400/40 bg-orange-600 px-4 py-3 text-base font-bold text-white transition-colors hover:bg-orange-500 active:bg-orange-700"
          >
            <span className="text-lg leading-none">🖨</span>
            {bekleyenFis.istasyonlar.join(' + ')} · Gönder
            <span className="rounded-full bg-white/25 px-2 py-0.5 text-sm tabular-nums">
              {bekleyenFis.adet}
            </span>
          </button>
        ) : (
          sonGonderim && (
            <div className="shrink-0 border-t border-emerald-500/30 bg-emerald-500/10 px-4 py-1.5 text-center text-xs font-semibold text-emerald-300">
              ✓ Yazıcıya gönderildi — {sonGonderim}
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
            {optimistikKalemler.length > 0 && (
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
          {optimistikKalemler.length === 0 ? (
            <p className="px-2 py-8 text-center text-sm text-slate-500">
              Henüz ürün eklenmedi. Soldan seç.
            </p>
          ) : (
            <div className="space-y-3">
              <KalemGrubu
                kalemler={kendi}
                secili={secili}
                onToggle={toggleSecili}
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
                    <span className="min-w-0 flex-1 truncate line-through">
                      {i.urunAd}
                      {i.adet > 1 && ` ×${i.adet}`}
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
              <b className="tabular-nums text-sky-300">{seciliKalemler.length}</b>{' '}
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
            {adisyonId && (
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

          {adisyonId && (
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
          baslik={`${seciliKalemler.length} kalemi taşı`}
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
        const baz = tamFiyat(duzenle.birimFiyat, duzenle.porsiyon);
        const urun = urunMap.get(duzenle.urunId);
        // Menüden kalkmış üründe mevcut porsiyon ≠ tam ise seçim yine gösterilsin.
        const portionable = urun?.portionable ?? duzenle.porsiyon !== 1;
        return (
        <ModalKabuk
          baslik={duzenle.urunAd}
          onClose={() => setDuzenle(null)}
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
                <Ikon ad="yemek" className="h-6 w-6 text-slate-600" />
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

          {/* Mutfak tercihleri — ürünün kategorisine göre gruplar (kebap/lahmacun…) */}
          <div className="mt-4 space-y-3">
            {mutfakGruplari(urun?.category).map((grup) => (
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

      {/* MODAL: Gönderilmemiş fişli ürünle masadan çıkış uyarısı */}
      {modal === 'gonderUyari' && (
        <ModalKabuk baslik="Gönderilmemiş sipariş" onClose={() => setModal(null)}>
          <p className="mb-3 text-sm text-slate-300">
            <b className="text-orange-300">
              {bekleyenFis.istasyonlar.join(' + ')} · {bekleyenFis.adet} ürün
            </b>{' '}
            henüz yazıcıya gönderilmedi. Göndermeden çıkarsan fiş basılmaz.
          </p>
          <div className="flex flex-col gap-2">
            <button
              onClick={() => {
                const devam = cikisDevamRef.current;
                setModal(null);
                // Gönder kuyruğa girer; bitmesini bekleyip çık (sayfa değişince
                // istek yarıda kalmasın).
                // Başarısızsa ekranda kal: hata Gönder çubuğunda görünür, sipariş unutulmaz.
                void mutfagaGonder().then((ok) => {
                  if (ok) devam?.();
                });
              }}
              className="w-full rounded-lg bg-orange-600 py-2.5 font-bold text-white hover:bg-orange-500"
            >
              🖨 Gönder ve çık
            </button>
            <button
              onClick={() => {
                const devam = cikisDevamRef.current;
                setModal(null);
                devam?.();
              }}
              className="w-full rounded-lg border border-slate-600 py-2.5 font-semibold text-slate-200 hover:bg-slate-800"
            >
              Göndermeden çık
            </button>
            <button
              onClick={() => setModal(null)}
              className="w-full rounded-lg py-2 text-sm text-slate-400 hover:bg-slate-800"
            >
              Vazgeç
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
  onDuzenle,
  onSil,
  gorsel,
}: {
  kalemler: KalemDetay[];
  secili: Set<number>;
  onToggle: (id: number) => void;
  onDuzenle: (k: KalemDetay) => void;
  onSil: (k: KalemDetay) => void;
  gorsel: (urunId: string) => string | undefined;
}) {
  return (
    <ul className="space-y-1">
      {kalemler.map((k) => {
        const odendi = k.durum === 'odendi';
        const resim = gorsel(k.urunId);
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
            ) : (
              <input
                type="checkbox"
                checked={secili.has(k.id)}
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
              disabled={odendi}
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
              {k.not && (
                <span className="truncate text-[11px] text-amber-300/80">
                  {k.not}
                </span>
              )}
            </button>
            <span
              className={`shrink-0 tabular-nums ${
                k.ikram ? 'text-emerald-300' : 'text-slate-200'
              }`}
            >
              {k.ikram ? '₺0' : para(k.birimFiyat * k.adet)}
            </span>
            {!odendi && (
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
