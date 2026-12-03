// Pusher kanal/olay sabitleri — hem sunucu (tetikleme) hem istemci (dinleme) kullanır.
// Nötr modül ('use client' yok) ki sunucu rotaları da import edebilsin.

export const SALON_KANAL = 'salon';
export const OLAY_MASA = 'masa-guncellendi';
export const OLAY_ADISYON_KAPANDI = 'adisyon-kapandi';

// --- Mutfak ekranı (KDS) ---
// Ayrı kanal: mutfak ekranı yalnız mutfak olaylarını dinler (salon trafiğinden
// bağımsız).
export const MUTFAK_KANAL = 'mutfak';
// Mutfak verisi değişti (kalem eklendi/değişti) → mutfak ekranı yeniden çeksin.
export const OLAY_MUTFAK = 'mutfak-guncellendi';
// Mutfağa gitmiş bir kalem iptal edildi/azaltıldı → mutfak ekranı uyarsın (israf önleme).
// Yükte `istasyon` var: istasyona kilitli ekran yalnız kendi iptalini duyar.
export const OLAY_MUTFAK_IPTAL = 'mutfak-iptal';

// --- Taslak sinyali ---
// Bir cihazda bir masaya gönderilmemiş (taslak) sipariş girilmeye başlandı /
// bitti. Ayrı kanal: salon kanalı ekrandan çıkınca unsubscribe edilir, bu
// kanal ise uygulama boyunca açık kalır (masa ekranı da duyar).
// Yük: { anahtar: "m:<masaId>" | "a:<adisyonId>", var: boolean, cihaz: string }
export const TASLAK_KANAL = 'taslak';
export const OLAY_TASLAK = 'taslak-degisti';
