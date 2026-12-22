import { useSyncExternalStore } from "react";
import { trackKey } from "./userData";
import type { RecognizedItem } from "./statsTypes";

/**
 * Dinleme geçmişi (cihazda, localStorage). Günlük toplamlar tutulur: gün → şarkı → [çalma, ms], saat → ms.
 * Hafta/ay/yıl özetleri bunlardan hesaplanır; her şarkı çalma kaydı ayrı tutulmaz, bu yüzden yıllarca küçük kalır.
 */
const KEY = "viola.history.v1";
const REC_KEY = "viola.recognized";

export type Meta = { ti: string; ar: string; f: number; l: number; c?: string };
export type Day = { t: Record<string, [number, number]>; h: number[] };
export type HistoryStore = { since: number; meta: Record<string, Meta>; days: Record<string, Day> };

function read<T>(key: string, fb: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fb;
  } catch {
    return fb;
  }
}

let store: HistoryStore = read<HistoryStore>(KEY, { since: 0, meta: {}, days: {} });
let recognized: RecognizedItem[] = read<RecognizedItem[]>(REC_KEY, []);
let version = 0;
const subs = new Set<() => void>();
const emit = () => {
  version++;
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

let writeTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleWrite() {
  if (writeTimer) return;
  writeTimer = setTimeout(flushHistory, 4000);
}
export function flushHistory() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* depolama dolu ya da kapalı: bellekte kalır */
  }
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushHistory();
  });
}

export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Dinlenen süreyi (ve eşik aşıldıysa bir çalmayı) bugünün kaydına ekler. */
export function recordListen(track: { title: string; artist: string; cover?: string }, ms: number, countedPlay: boolean, at = Date.now()) {
  if (ms <= 0 && !countedPlay) return;
  const k = trackKey(track);
  const d = new Date(at);
  const dk = dayKey(d);
  if (!store.since) store.since = at;
  const day = (store.days[dk] ??= { t: {}, h: new Array(24).fill(0) });
  const cur = (day.t[k] ??= [0, 0]);
  if (countedPlay) cur[0] += 1;
  cur[1] += Math.round(ms);
  day.h[d.getHours()] += Math.round(ms);
  const m = store.meta[k];
  if (m) {
    m.l = at;
    if (track.cover && !m.c) m.c = track.cover;
  } else store.meta[k] = { ti: track.title, ar: track.artist, f: at, l: at, c: track.cover };
  scheduleWrite();
  emit();
}

export const getHistory = () => store;
export const useHistoryVersion = () => useSyncExternalStore(subscribe, () => version);

export function addRecognized(item: Omit<RecognizedItem, "at">) {
  recognized = [{ ...item, at: Date.now() }, ...recognized.filter((r) => trackKey(r) !== trackKey(item))].slice(0, 30);
  try {
    localStorage.setItem(REC_KEY, JSON.stringify(recognized));
  } catch {
    /* yok say */
  }
  emit();
}
export const getRecognized = () => recognized;
