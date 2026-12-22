import { registerPlugin } from "@capacitor/core";
import type { Entry } from "./downloader";

/**
 * Keşfet: şarkı adıyla arama (dinle + indir) ve Shazam benzeri tanıma.
 * Tasarım (UI) ve arka uç (Java) bu sözleşmeye göre ayrı ayrı yazılır; burayı değiştirmeden önce ikisini de kontrol et.
 */

/** Arama sonucu: tek bir YouTube / YouTube Music kaydı. */
export type SearchResult = {
  /** YouTube video kimliği (benzersiz). */
  id: string;
  title: string;
  artist: string;
  /** Milisaniye; bilinmiyorsa 0. */
  durationMs: number;
  /** Kare kapak adresi (https). */
  cover: string;
  /** Tam YouTube adresi: indirme ve dinleme bunu kullanır. */
  url: string;
};

/** Tanıma sonucu (Shazam benzeri). */
export type RecognizeResult = {
  title: string;
  artist: string;
  album?: string;
  cover?: string;
  /** Eşleşen şarkının Spotify / YouTube bağlantısı varsa. */
  url?: string;
};

export type RecognizeEvent =
  | { type: "listening"; level: number } // 0..1 mikrofon ses seviyesi (animasyon için, ~15 Hz)
  | { type: "processing" }
  | { type: "result"; result: RecognizeResult }
  | { type: "none" } // eşleşme yok
  | { type: "error"; message: string };

export interface ViolaDiscoverPlugin {
  /** Şarkı ara: YouTube Music "şarkılar" öncelikli, en fazla `limit` sonuç. */
  search(opts: { query: string; limit?: number }): Promise<{ results: SearchResult[] }>;
  /** Uygulama içinde dinle: sonuç akıştan çalınır (indirmeden). Çalan şarkı normal oynatıcıya düşer. */
  playStream(opts: { result: SearchResult }): Promise<void>;
  /** Akış adreslerini arka planda önceden çözer (Oynat anında hazır olsun). Hemen döner; en çok 2 id işlenir, indirme sürerken atlanır. */
  prefetch(opts: { ids: string[] }): Promise<void>;
  /** PNG'yi (base64, "data:" öneki olmadan) sistem paylaşım menüsüyle paylaşır. */
  shareImage(opts: { base64: string; name?: string }): Promise<void>;
  /** Widget / Hızlı Ayarlar kutucuğu bir ekran istediyse rotasını verir (bir kez). */
  takeRoute(): Promise<{ route?: string }>;
  /** Mikrofonu dinleyip şarkıyı tanır (en çok ~12 sn). Olaylar "recognize" olarak gelir. Mikrofon izni ister. */
  recognizeStart(): Promise<void>;
  recognizeStop(): Promise<void>;
  addListener(event: "recognize", cb: (e: RecognizeEvent) => void): Promise<{ remove: () => Promise<void> }>;
}

export const ViolaDiscover = registerPlugin<ViolaDiscoverPlugin>("ViolaDiscover");

/** Arama sonucunu indirme kuyruğunun anlayacağı Entry'e çevirir (kaynak: YouTube bağlantısı). */
export function resultToEntry(r: SearchResult, id: string): Entry {
  return { id, title: r.title, artist: r.artist, album: "", cover: r.cover, durationMs: r.durationMs, source: "yt", url: r.url };
}
