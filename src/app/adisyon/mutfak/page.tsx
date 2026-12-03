import { getMutfakSiparisleri } from '@/lib/mutfak-siparis';
import { ISTASYONLAR } from '@/lib/mutfak';
import { MutfakClient } from './MutfakClient';

// Mutfak ekranı (KDS). İlk veri sunucuda çekilir (hızlı ilk boya), sonra istemci
// Pusher ile canlı kalır ve /api/mutfak'tan yeniden çeker.
// ?istasyon=firin → ekran o istasyona kilitlenir (fırın/ızgara tabletine yer imi).
export const dynamic = 'force-dynamic';

export default async function MutfakPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [siparisler, sp] = await Promise.all([getMutfakSiparisleri(), searchParams]);
  const istasyon = typeof sp.istasyon === 'string' && ISTASYONLAR[sp.istasyon] ? sp.istasyon : null;
  return <MutfakClient initial={siparisler} urlIstasyon={istasyon} />;
}
