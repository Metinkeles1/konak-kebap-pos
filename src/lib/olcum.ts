// Sunucu tarafı süre ölçümü (performans teşhisi). Adımlar `Server-Timing`
// başlığına yazılır → tarayıcı DevTools > Network > Timing sekmesinde görünür;
// ayrıca Vercel loglarına tek satır düşer. Maliyeti ihmal edilebilir.
export function olcumBaslat(etiket: string) {
  const t0 = performance.now();
  let son = t0;
  const adimlar: [string, number][] = [];

  return {
    // Bir önceki adımdan bu yana geçen süreyi `ad` ile kaydeder.
    adim(ad: string) {
      const n = performance.now();
      adimlar.push([ad, n - son]);
      son = n;
    },
    // `Server-Timing` başlık değeri (toplam dahil).
    baslik(): string {
      return [...adimlar, ['toplam', performance.now() - t0] as [string, number]]
        .map(([a, d]) => `${a};dur=${d.toFixed(1)}`)
        .join(', ');
    },
    logla() {
      const parca = adimlar.map(([a, d]) => `${a}=${d.toFixed(0)}ms`).join(' ');
      console.log(`[süre] ${etiket} ${parca} toplam=${(performance.now() - t0).toFixed(0)}ms`);
    },
  };
}
