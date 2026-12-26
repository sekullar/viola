import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { PcTrackInfo } from "./ephemeral";

/** Cihazdaki bir şarkı (MediaStore). Gerçek veri modeli packages/api-spec'e taşınınca buradan kalkacak. */
export type LocalTrack = {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  albumId: number;
  uri: string;
  /** MediaStore göreli yolu (örn. "Music/Viola/İndirilenler/"). */
  path?: string;
  /** MediaStore eklenme zamanı (sn). İndirilen playlist'lerde indirme = playlist sırası. */
  added?: number;
};

/** Tekrar kipi: 0 kapalı, 1 tek şarkı, 2 tüm liste. */
export type RepeatMode = 0 | 1 | 2;

export type PlayerState = {
  playing: boolean;
  positionMs: number;
  durationMs: number;
  index: number;
  mediaId: string;
  hasQueue: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  speed: number;
  /** Uyku zamanlayıcısının bitişi (epoch ms); 0 = kapalı. */
  sleepAt: number;
  /** Çalan şarkı bilgisayardan akıyorsa bilgisi (yalnız telefon). */
  pc?: PcTrackInfo;
};

/** Ses analizi paketi: 32 log bant (0..1), ses şiddeti, stereo genişliği, vuruş bayrağı. */
export type VizFrame = { bands: number[]; level: number; stereo: number; beat: boolean; strength?: number; bass?: number; lead?: number };

export interface ViolaPlayerPlugin {
  scanLocal(): Promise<{ tracks: LocalTrack[] }>;
  setQueue(opts: { tracks: LocalTrack[]; index: number; play?: boolean; positionMs?: number }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  seek(opts: { positionMs: number }): Promise<void>;
  setBooster(opts: { enabled: boolean }): Promise<void>;
  setFade(opts: { seconds: number }): Promise<void>;
  setNormalize(opts: { enabled: boolean }): Promise<void>;
  /** Dış kontrol (Sentinel): anahtar ve eşleştirme durumu. */
  getControl(): Promise<{ enabled: boolean; paired: boolean }>;
  setControl(opts: { enabled: boolean }): Promise<{ enabled: boolean; paired: boolean }>;
  resetControl(): Promise<{ enabled: boolean; paired: boolean }>;
  setShuffle(opts: { enabled: boolean }): Promise<void>;
  setRepeat(opts: { mode: RepeatMode }): Promise<void>;
  setSpeed(opts: { speed: number }): Promise<void>;
  setSleep(opts: { minutes: number }): Promise<void>;
  /** pc: kuyruktaki, bilgisayardan akan şarkılar (yalnız telefon). */
  getQueue(): Promise<{ ids: string[]; index: number; pc?: PcTrackInfo[] }>;
  skipTo(opts: { index: number }): Promise<void>;
  moveItem(opts: { from: number; to: number }): Promise<void>;
  removeItem(opts: { index: number }): Promise<void>;
  addItem(opts: { track: LocalTrack; next?: boolean }): Promise<void>;
  deleteTracks(opts: { uris: string[] }): Promise<{ deleted: number }>;
  getState(): Promise<PlayerState>;
  /** Albüm kapağı (data URL) ve baskın ton (#rrggbb); kapak yoksa boş nesne. */
  getCover(opts: { uri: string; size?: number }): Promise<{ cover?: string; color?: string }>;
  vizEnable(opts: { enabled: boolean }): Promise<void>;
  vizLead(): Promise<{ lead: number }>;
  /** AOD modu: yatay yönlendirme + ekran açık + sistem çubukları gizli; false hepsini geri alır. */
  aod(opts: { on: boolean }): Promise<void>;
  addListener(event: "state", cb: (s: PlayerState) => void): Promise<PluginListenerHandle>;
  addListener(event: "viz", cb: (f: VizFrame) => void): Promise<PluginListenerHandle>;
}

/** Tarayıcıda (geliştirme) eklenti yoktur; çağrılar "unimplemented" hatasıyla döner. */
export const ViolaPlayer = registerPlugin<ViolaPlayerPlugin>("ViolaPlayer");
