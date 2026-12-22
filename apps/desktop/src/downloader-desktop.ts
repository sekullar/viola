/**
 * Masaüstünde indirme eklentisi yok (Android'e özgü). Mobil `player/downloader` modülünün yerine geçer (bkz. vite.config.ts):
 * türler ve sabitler aynen gelir, yalnız `ViolaDownloader` yer tutucudur. Dinleyici eklemek sessizce başarılı olur,
 * diğer çağrılar anlaşılır bir hatayla reddedilir (arayüzde zaten gösterilmeyen ekranlardan çağrılırsa çökmesin).
 */
import type { ViolaDownloaderPlugin } from "../../mobile/src/player/downloader";

export * from "../../mobile/src/player/downloader";

export const ViolaDownloader: ViolaDownloaderPlugin = new Proxy({} as ViolaDownloaderPlugin, {
  get(_target, prop) {
    if (prop === "addListener") return () => Promise.resolve({ remove: async () => {} });
    if (prop === "then") return undefined; // await ile sarılırsa Promise sanılmasın
    return () => Promise.reject(new Error("İndirme masaüstü sürümünde henüz yok"));
  },
});
