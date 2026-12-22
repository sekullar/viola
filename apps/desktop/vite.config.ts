import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, normalizePath, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const here = path.dirname(fileURLToPath(import.meta.url));
const mobileSrc = path.resolve(here, "../mobile/src");
const nativeMobile = path.join(mobileSrc, "player", "native.ts");
// Vite kimlikleri her zaman "/" ayracı kullanır; Windows yolu olduğu gibi verilirse aynı modül iki kopya olarak paketlenir (iki ses motoru!)
const nativeDesktop = normalizePath(path.resolve(here, "src/native-desktop.ts"));
const downloaderMobile = path.join(mobileSrc, "player", "downloader.ts");
const downloaderDesktop = normalizePath(path.resolve(here, "src/downloader-desktop.ts"));

/**
 * Mobil uygulamanın ekranları ve mantığı aynen kullanılır; tek fark ses motoru: `player/native` (Capacitor / Android)
 * içe aktarıldığı her yerde masaüstü karşılığıyla (`native-desktop.ts`) değiştirilir.
 */
function desktopNative(): Plugin {
  return {
    name: "viola-desktop-native",
    enforce: "pre",
    async resolveId(source, importer, opts) {
      if (!importer || !/(^|[\/])(native|downloader)$/.test(source)) return null;
      if (path.normalize(importer) === path.normalize(downloaderDesktop)) return null; // yer tutucu gerçek modülü okuyabilsin
      const r = await this.resolve(source, importer, { ...opts, skipSelf: true });
      if (!r) return null;
      const id = path.normalize(r.id);
      if (id === path.normalize(nativeMobile)) return nativeDesktop;
      if (id === path.normalize(downloaderMobile)) return downloaderDesktop;
      return null;
    },
  };
}

export default defineConfig({
  plugins: [desktopNative(), react(), tailwindcss()],
  publicDir: "test-assets", // Aşama 1: örnek şarkı (sonra kalkacak)
  clearScreen: false,
  server: { port: 5188, strictPort: true, fs: { allow: [path.resolve(here, "../..")] } },
  build: { target: "es2022" },
});
