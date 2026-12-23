import { useSyncExternalStore } from "react";
import { emptyState, extrasAdd, extrasAddMany, extrasRemove, fromWire, likeToggle as toggle, listAdd, listCreate as create, listDelete as drop, listRemove, listRename as rename, merge, migrateLegacy, prune, toWire, view, type SyncState } from "./sync/merge";

const LIKED_KEY = "viola.liked", LISTS_KEY = "viola.user.lists", EXTRAS_KEY = "viola.folder.extras";
const STATE_KEY = "viola.sync.state", DEVICE_KEY = "viola.sync.deviceId";
const COVERS_KEY = "viola.user.covers";
export const LIKED_NAME = "Beğenilenler";
export const trackKey = (t: { title: string; artist: string }) => `${t.artist}\u0001${t.title}`.toLowerCase();
function read<T>(key: string, fallback: T): T { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; } }
function newId(): string { try { return crypto.randomUUID(); } catch { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; } }
let deviceId = read<string>(DEVICE_KEY, "");
if (!deviceId) { deviceId = newId(); try { localStorage.setItem(DEVICE_KEY, deviceId); } catch { /* localStorage unavailable */ } }
function loadState(): SyncState {
  // Durum telefon/bilgisayar arasında da giden "wire" metni olarak saklanır; ham metin olarak okunmalı (JSON.parse edilirse nesne olur ve yüklenemez).
  let saved: string | null = null;
  try { saved = localStorage.getItem(STATE_KEY); } catch { saved = null; }
  const parsed = saved ? fromWire(saved) : null;
  if (parsed) return prune(parsed);
  const legacy = <T>(key: string, backup: string, fallback: T): T => {
    try { const raw = localStorage.getItem(key) ?? localStorage.getItem(backup); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
  };
  const migrated = migrateLegacy(deviceId, legacy(LIKED_KEY, "viola.sync.legacy.liked", []), legacy(LISTS_KEY, "viola.sync.legacy.lists", {}), legacy(EXTRAS_KEY, "viola.sync.legacy.extras", {}));
  try {
    // Back up old values before committing the new representation; retries are harmless.
    for (const [suffix, key] of [["liked", LIKED_KEY], ["lists", LISTS_KEY], ["extras", EXTRAS_KEY]] as const) {
      const old = localStorage.getItem(key); if (old !== null && localStorage.getItem(`viola.sync.legacy.${suffix}`) === null) localStorage.setItem(`viola.sync.legacy.${suffix}`, old);
    }
    localStorage.setItem(STATE_KEY, toWire(migrated));
    localStorage.removeItem(LIKED_KEY); localStorage.removeItem(LISTS_KEY); localStorage.removeItem(EXTRAS_KEY);
  } catch { /* keep legacy source if storage cannot complete migration */ }
  return migrated;
}
let state = loadState();
let snapshot = view(state);
const subs = new Set<() => void>(), localSubs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
export function onLocalChange(cb: () => void): () => void { localSubs.add(cb); return () => void localSubs.delete(cb); }
export function getDeviceId(): string { return deviceId; }
export function getSyncSnapshot(): string { return toWire(state); }
function commit(next: SyncState, local: boolean) {
  // Merge metadata is deterministic across peers; local edits must still use this device's identity.
  state = prune({ ...next, deviceId }); snapshot = view(state);
  try { localStorage.setItem(STATE_KEY, toWire(state)); } catch { /* in-memory state remains usable */ }
  emit(); if (local) localSubs.forEach((f) => f());
}
export function applyRemoteSnapshot(json: string): { ok: boolean; changed: boolean } {
  const remote = fromWire(json); if (!remote) return { ok: false, changed: false };
  const next = prune(merge(state, remote)); const changed = toWire(next) !== toWire(state);
  if (changed) commit(next, false);
  return { ok: true, changed };
}
function listIdForViewName(name: string): string | undefined {
  const used = new Set<string>();
  for (const [lid, list] of Object.entries(state.lists).filter(([, x]) => !x.d).sort(([a], [b]) => a.localeCompare(b))) {
    const base = list.name.v; let visible = base, n = 2; while (used.has(visible)) visible = `${base} (${n++})`; used.add(visible);
    if (visible === name) return lid;
  }
  return undefined;
}
export const useLikedKeys = () => useSyncExternalStore(subscribe, () => snapshot.liked);
export const useUserLists = () => useSyncExternalStore(subscribe, () => snapshot.lists);
export const useFolderExtras = () => useSyncExternalStore(subscribe, () => snapshot.extras);
export function toggleLike(t: { title: string; artist: string }) { commit(toggle(state, trackKey(t)), true); }

/** Boş/çakışan ad için null döner. */
export function createList(name: string): string | null {
  const n = name.trim().replace(/\s+/g, " ").slice(0, 60);
  if (!n || n === LIKED_NAME || n in snapshot.lists) return null;
  const lid = newId(); commit(create(state, lid, n), true); return n;
}

let covers: Record<string, string> = read<Record<string, string>>(COVERS_KEY, {});
export const useUserCovers = () => useSyncExternalStore(subscribe, () => covers);
function setCovers(next: Record<string, string>) { covers = next; try { localStorage.setItem(COVERS_KEY, JSON.stringify(covers)); } catch { /* yok say */ } emit(); }
export function setListCover(name: string, dataUrl: string | null) {
  if (!dataUrl) { const { [name]: _g, ...rest } = covers; void _g; setCovers(rest); }
  else setCovers({ ...covers, [name]: dataUrl });
}
export function imageFileToCover(file: File, size = 640): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { const s = Math.min(img.naturalWidth, img.naturalHeight), cv = document.createElement("canvas"); cv.width = cv.height = Math.min(size, s); const ctx = cv.getContext("2d"); if (!ctx) return reject(new Error("canvas yok")); ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); resolve(cv.toDataURL("image/jpeg", 0.82)); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("görsel okunamadı")); }; img.src = url;
  });
}
export function deleteList(name: string) {
  const lid = listIdForViewName(name);
  if (lid) commit(drop(state, lid), true);
  if (name in covers) setListCover(name, null);
}
export function renameList(from: string, to: string): string | null {
  const n = to.trim().replace(/\s+/g, " ").slice(0, 60), lid = listIdForViewName(from);
  if (!n || n === from || n === LIKED_NAME || n in snapshot.lists || !lid) return null;
  commit(rename(state, lid, n), true);
  if (from in covers) { const { [from]: c, ...rest } = covers; setCovers({ ...rest, [n]: c }); }
  return n;
}
/**
 * Bu cihazdaki klasör playlist'lerinin (indirilenler) içeriğini eşitleme verisine yazar; böylece öbür cihaz aynı şarkıları
 * kendi kütüphanesinde bulduğu ölçüde o playlist'i gösterebilir. Yalnız eksik şarkılar eklenir (kararlı hâle gelince değişiklik yapmaz).
 */
export function publishFolderKeys(folders: Record<string, string[]>) {
  let next = state, changed = false;
  for (const [name, keys] of Object.entries(folders)) {
    if (!keys.length) continue;
    const after = extrasAddMany(next, name, keys);
    if (after !== next) { next = after; changed = true; }
  }
  if (changed) commit(next, true);
}
export function addToList(name: string, t: { title: string; artist: string }) {
  const k = trackKey(t), lid = listIdForViewName(name);
  if (lid) { if (!snapshot.lists[name]?.includes(k)) commit(listAdd(state, lid, k), true); return; }
  if (!snapshot.extras[name]?.includes(k)) commit(extrasAdd(state, name, k), true);
}
export function removeFromList(name: string, t: { title: string; artist: string }) {
  const k = trackKey(t), lid = listIdForViewName(name);
  if (lid) { if (snapshot.lists[name]?.includes(k)) commit(listRemove(state, lid, k), true); return; }
  if (snapshot.extras[name]?.includes(k)) commit(extrasRemove(state, name, k), true);
}
