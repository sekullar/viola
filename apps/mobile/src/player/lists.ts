import { Capacitor } from "@capacitor/core";
import { ViolaDownloader } from "./downloader";
import { ViolaPlayer } from "./native";

/** İndirilen playlist/albümlerin kapakları: klasör adı → yerel dosya yolu (eski kayıtlarda uzak adres). */
const KEY = "viola.dl.lists";

/** Native `safe()` ile aynı kural: dosya adında geçersiz karakterleri at, boşlukları sadeleştir. */
export function safeName(s: string) {
  const r = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
  return (r.length > 120 ? r.slice(0, 120) : r).trim();
}

export function loadCovers(): Record<string, string> {
  try {
    const v = localStorage.getItem(KEY);
    return v ? (JSON.parse(v) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveCover(name: string, pathOrUrl: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadCovers(), [safeName(name)]: pathOrUrl }));
  } catch {
    /* yok say */
  }
}

/** Kayıtlı değeri <img src> için çevirir. */
export function coverSrc(value: string | undefined) {
  if (!value) return undefined;
  return value.startsWith("/") ? Capacitor.convertFileSrc(value) : value;
}

/** Playlist'in kaynağı: bağlantı ve kaynaktaki toplam şarkı sayısı ("43 şarkı eksik" göstergesi ve devam ettirme için). */
const SRC_KEY = "viola.dl.sources";
export type ListSource = { url: string; total: number };

export function loadSources(): Record<string, ListSource> {
  try {
    const v = localStorage.getItem(SRC_KEY);
    return v ? (JSON.parse(v) as Record<string, ListSource>) : {};
  } catch {
    return {};
  }
}

export function saveSource(name: string, url: string, total: number) {
  try {
    localStorage.setItem(SRC_KEY, JSON.stringify({ ...loadSources(), [safeName(name)]: { url, total } }));
  } catch {
    /* yok say */
  }
}

/** Eski kayıtlardaki 300 px Spotify kapak adreslerini 640 px sürümüne çevirir (aynı görsel, daha büyük). */
const upscale = (u: string) => u.replace("ab67706c0000da84", "ab67706c0000bebb").replace("ab67616d00001e02", "ab67616d0000b273");

/** Yerel dosyaya inememiş (hâlâ uzak adres olan) kapakları yeniden indirmeyi dener. */
let repairing = false;
export function repairCovers(onChange: () => void) {
  if (repairing) return;
  const covers = Object.entries(loadCovers());
  const pending = covers.filter(([, v]) => v.startsWith("http"));
  // Geliştirme sürümünden (com.viola.app.dev) taşınan kayıtlar silinmiş dosyaya işaret eder: kaynak bağlantıdan yeniden çözülüp indirilir.
  const stale = covers.filter(([, v]) => v.includes("/com.viola.app.dev/"));
  if (pending.length === 0 && stale.length === 0) return;
  repairing = true;
  const sources = loadSources();
  Promise.all([
    ...pending.map(([name, url]) =>
      ViolaDownloader.saveCover({ name, url: upscale(url) })
        .then(({ path }) => saveCover(name, path))
        .catch(() => {}),
    ),
    ...stale.map(([name]) => {
      const src = sources[safeName(name)]?.url;
      // Kaynak bağlantı kayıtlı değilse (ya da çözülemezse) klasördeki ilk şarkının gömülü kapağı kullanılır.
      const fromTrack = () => {
        try {
          const lib = JSON.parse(localStorage.getItem("viola.library.v1") ?? "[]") as { uri: string; path?: string }[];
          const key = "İndirilenler/" + safeName(name) + "/";
          const t = lib.find((x) => (x.path ?? "").includes(key));
          if (!t) return Promise.resolve();
          return ViolaPlayer.getCover({ uri: t.uri, size: 400 }).then((r) => {
            if (r.cover) saveCover(name, r.cover);
          });
        } catch {
          return Promise.resolve();
        }
      };
      if (!src) return fromTrack().catch(() => {});
      return ViolaDownloader.resolve({ url: src })
        .then((r) => (r.list?.cover ? ViolaDownloader.saveCover({ name, url: upscale(r.list.cover) }) : Promise.reject(new Error("kapak yok"))))
        .then(({ path }) => saveCover(name, path))
        .catch(() => fromTrack().catch(() => {}));
    }),
  ]).finally(() => {
    repairing = false;
    onChange();
  });
}

/** Silinen indirme klasörünün kapak ve kaynak kaydını unutur (aksi halde aynı adla yeni liste eski kapakla açılır). */
export function forgetList(name: string) {
  const k = safeName(name);
  try {
    const c = loadCovers();
    delete c[k];
    localStorage.setItem(KEY, JSON.stringify(c));
    const s = loadSources();
    delete s[k];
    localStorage.setItem(SRC_KEY, JSON.stringify(s));
  } catch {
    /* depolama yoksa önemli değil */
  }
}
