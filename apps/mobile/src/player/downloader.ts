import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export type Quality = "flac" | "mp3_320" | "mp3_192" | "mp3_128" | "orijinal";

export const QUALITIES: { id: Quality; label: string; hint: string }[] = [
  { id: "flac", label: "FLAC", hint: "Kayıpsız (büyük dosya)" },
  { id: "mp3_320", label: "Yüksek", hint: "MP3 320 kbps" },
  { id: "mp3_192", label: "Orta", hint: "MP3 192 kbps" },
  { id: "mp3_128", label: "Düşük", hint: "MP3 128 kbps" },
  { id: "orijinal", label: "Orijinal", hint: "Dönüştürme yok (en iyi akış)" },
];

/** Bağlantıdan çözülen tek şarkı. */
export type Entry = {
  id: string;
  title: string;
  artist: string;
  album: string;
  cover: string;
  durationMs: number;
  source: "yt" | "spotify";
  url?: string;
  query?: string;
  /** Spotify 30 sn önizleme adresi: indirilen ses bununla parmak izi karşılaştırılarak doğrulanır. */
  preview?: string;
  /** Playlist/albüm adı: şarkılar bu adla bir alt klasöre iner. */
  playlist?: string;
};

export type ListInfo = { name: string; cover: string; kind: "playlist" | "album" | string };

export type DlEvent =
  | { type: "begin"; id: string }
  | { type: "progress"; id: string; progress: number; status: string }
  | { type: "done"; id: string; uri: string; exists: boolean }
  | { type: "error"; id: string; message: string };

export interface ViolaDownloaderPlugin {
  resolve(opts: { url: string }): Promise<{ entries: Omit<Entry, "id">[]; list?: ListInfo }>;
  start(opts: { entries: Entry[]; quality: Quality }): Promise<void>;
  saveCover(opts: { name: string; url: string }): Promise<{ path: string }>;
  cancel(): Promise<void>;
  addListener(event: "dl", cb: (e: DlEvent) => void): Promise<PluginListenerHandle>;
}

export const ViolaDownloader = registerPlugin<ViolaDownloaderPlugin>("ViolaDownloader");
