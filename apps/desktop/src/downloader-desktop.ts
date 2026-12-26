/**
 * Masaüstü indirme köprüsü: mobil `player/downloader` sözleşmesini Tauri komutlarına (`src-tauri/src/downloader.rs`) bağlar.
 * Ayrıca masaüstüne özgü araç (yt-dlp + ffmpeg) durum ve kurulum yardımcıları sunar.
 */
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DlEvent, Entry, ListInfo, Quality, ViolaDownloaderPlugin } from "../../mobile/src/player/downloader";

export * from "../../mobile/src/player/downloader";

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type ToolsStatus = {
  ready: boolean;
  ytDlp: string | null;
  ffmpeg: string | null;
  dir: string;
};

export type ToolProgress = {
  stage: "yt-dlp" | "ffmpeg" | "extract" | "verify" | "done" | "error" | string;
  progress: number;
  downloaded: number;
  total: number | null;
  message?: string;
};

/** İsimle arama sonucu; `exists`: şarkı indirme klasöründe zaten var. */
export type SearchHit = Omit<Entry, "id"> & { videoId: string; exists: boolean };

/** Şarkı adıyla YouTube Music / YouTube araması yapar. */
export async function searchSongs(query: string, limit = 20): Promise<SearchHit[]> {
  if (!inTauri) throw new Error("Arama yalnızca masaüstü uygulamasında çalışır");
  return invoke<SearchHit[]>("dl_search", { query, limit });
}

export async function getToolsStatus(): Promise<ToolsStatus> {
  if (!inTauri) {
    return { ready: false, ytDlp: null, ffmpeg: null, dir: "" };
  }
  return invoke<ToolsStatus>("dl_tools_status");
}

export async function installTools(onProgress?: (ev: ToolProgress) => void): Promise<ToolsStatus> {
  if (!inTauri) {
    throw new Error("Araç kurulumu yalnızca masaüstü uygulamasında çalışır");
  }
  const unlisten = onProgress
    ? await listen<ToolProgress>("viola-dl-tools", (e) => onProgress(e.payload))
    : undefined;
  try {
    return await invoke<ToolsStatus>("dl_tools_install");
  } finally {
    unlisten?.();
  }
}

function toAssetUri(fileOrUri: string): string {
  if (!fileOrUri) return "";
  if (/^(https?|asset):\/\//i.test(fileOrUri)) return fileOrUri;
  return convertFileSrc(fileOrUri);
}

export const ViolaDownloader: ViolaDownloaderPlugin = {
  async resolve({ url }: { url: string }) {
    if (!inTauri) throw new Error("İndirme yalnızca masaüstü uygulamasında çalışır");
    return invoke<{ entries: Omit<Entry, "id">[]; list?: ListInfo }>("dl_resolve", { url });
  },

  async start({ entries, quality }: { entries: Entry[]; quality: Quality }) {
    if (!inTauri) throw new Error("İndirme yalnızca masaüstü uygulamasında çalışır");
    await invoke<void>("dl_start", { entries, quality });
  },

  async saveCover({ name, url }: { name: string; url: string }) {
    if (!inTauri) throw new Error("İndirme yalnızca masaüstü uygulamasında çalışır");
    const res = await invoke<{ path: string }>("dl_save_cover", { name, url });
    return { path: toAssetUri(res.path) };
  },

  async cancel() {
    if (!inTauri) return;
    await invoke<void>("dl_cancel");
  },

  async addListener(_event: "dl", cb: (e: DlEvent) => void) {
    if (!inTauri) {
      return { remove: async () => {} };
    }
    const unlisten = await listen<DlEvent>("viola-dl", (ev) => {
      const payload = ev.payload;
      if (payload.type === "done" && payload.uri) {
        cb({ ...payload, uri: toAssetUri(payload.uri) });
      } else {
        cb(payload);
      }
    });
    return {
      remove: async () => {
        unlisten();
      },
    };
  },
};
