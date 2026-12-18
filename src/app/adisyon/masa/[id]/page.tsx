import { notFound } from 'next/navigation';
import { getAdisyonDetay } from '@/lib/adisyon';
import { getMenu, grupla } from '@/lib/menu';
import { olcumBaslat } from '@/lib/olcum';
import { fisIstasyonlari } from '@/lib/paket-fis';
import { getSetMenuler } from '@/lib/set-menu-db';
import { AdisyonClient } from './AdisyonClient';

export const dynamic = 'force-dynamic';

export default async function MasaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const masaId = Number(id);
  if (!Number.isFinite(masaId)) notFound();

  // Masa açılış süresi teşhisi → Vercel loglarında "[süre] masa/<id> ..." satırı.
  const olcum = olcumBaslat(`masa/${masaId}`);
  const [detay, urunler, istasyonlar, setMenuler] = await Promise.all([
    getAdisyonDetay(masaId),
    getMenu(),
    fisIstasyonlari(),
    getSetMenuler(),
  ]);
  olcum.adim('db');
  olcum.logla();
  if (!detay) notFound();

  return (
    <AdisyonClient
      detay={detay}
      gruplar={grupla(urunler)}
      fisIstasyonlari={istasyonlar ?? []}
      setMenuler={setMenuler}
    />
  );
}
