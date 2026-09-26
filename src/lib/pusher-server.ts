import Pusher from 'pusher';
import { after } from 'next/server';

// Bir env değeri GERÇEKTEN dolu mu? Boş, tanımsız veya placeholder "..." ise kurulu sayma.
function gercek(v?: string): boolean {
  return !!v && v.trim() !== '' && v !== '...';
}

// Pusher anahtarları yoksa (henüz kurulmadıysa) null döner; tetikleme sessizce atlanır.
// Böylece sistem Pusher kurulmadan da çalışır (senkron olmaz, sayfa yenilenince güncellenir).
const hazir =
  gercek(process.env.PUSHER_APP_ID) &&
  gercek(process.env.NEXT_PUBLIC_PUSHER_KEY) &&
  gercek(process.env.PUSHER_SECRET) &&
  gercek(process.env.NEXT_PUBLIC_PUSHER_CLUSTER);

export const pusher = hazir
  ? new Pusher({
      appId: process.env.PUSHER_APP_ID!,
      key: process.env.NEXT_PUBLIC_PUSHER_KEY!,
      secret: process.env.PUSHER_SECRET!,
      cluster: process.env.NEXT_PUBLIC_PUSHER_CLUSTER!,
      useTLS: true,
    })
  : null;

async function gonder(kanal: string, olay: string, veri: unknown) {
  if (!pusher) return;
  try {
    await pusher.trigger(kanal, olay, veri);
  } catch (e) {
    console.error('Pusher tetikleme hatası:', e);
  }
}

// Güvenli tetikleyici — Pusher kurulu değilse hata fırlatmaz.
// Yayın HTTP cevabını BEKLETMEZ: after() ile cevap gönderildikten SONRA gider.
// Eskiden her route `await tetikle(...)` ile Pusher'a ayrı bir ağ turu atıp
// ancak ondan sonra cevap dönüyordu → her mutasyon (ürün ekleme dahil) bu tur
// kadar gecikiyordu. Veri zaten transaction'da kesinleşmiş olduğundan diğer
// cihazlara bildirimin birkaç ms sonra gitmesi doğruluğu etkilemez.
// Request kapsamı dışında (script vb.) çağrılırsa after() hata verir → doğrudan gönder.
export async function tetikle(kanal: string, olay: string, veri: unknown) {
  if (!pusher) return;
  try {
    after(() => gonder(kanal, olay, veri));
  } catch {
    await gonder(kanal, olay, veri);
  }
}
