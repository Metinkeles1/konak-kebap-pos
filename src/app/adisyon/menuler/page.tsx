import { getMenu, grupla } from '@/lib/menu';
import { adlariTazele } from '@/lib/set-menu';
import { getSetMenulerTaze } from '@/lib/set-menu-db';
import { MenulerClient } from './MenulerClient';

export const dynamic = 'force-dynamic';

export default async function MenulerPage() {
  const [urunler, menuler] = await Promise.all([getMenu(), getSetMenulerTaze()]);
  const adlar = new Map(urunler.map((u) => [u.id, u.name]));
  return (
    <MenulerClient
      gruplar={grupla(urunler)}
      ilkMenuler={menuler.map((m) => adlariTazele(m, (id) => adlar.get(id)))}
    />
  );
}
