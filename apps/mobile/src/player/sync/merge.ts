export type Stamp = { t: number; d?: true; deviceId: string };
export type NameStamp = { v: string; t: number; deviceId: string };
export type ListRecord = { name: NameStamp; t: number; deviceId: string; d?: true; items: Record<string, Stamp> };
export type SyncState = { deviceId: string; clock: number; liked: Record<string, Stamp>; lists: Record<string, ListRecord>; extras: Record<string, Record<string, Stamp>> };
export type View = { liked: string[]; lists: Record<string, string[]>; extras: Record<string, string[]> };
const DAY90 = 90 * 24 * 60 * 60 * 1000;
const MAX_WIRE = 5 * 1024 * 1024;

export function emptyState(deviceId: string): SyncState { return { deviceId, clock: 0, liked: {}, lists: {}, extras: {} }; }
function cmp(a: Stamp, b: Stamp): number { return a.t - b.t || a.deviceId.localeCompare(b.deviceId) || Number(!!a.d) - Number(!!b.d); }
function best<T extends Stamp>(a: T, b: T): T { return cmp(a, b) >= 0 ? a : b; }
function mergeMap<T extends Stamp>(a: Record<string, T>, b: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) out[k] = !a[k] ? b[k] : !b[k] ? a[k] : best(a[k], b[k]);
  return out;
}
export function merge(a: SyncState, b: SyncState): SyncState {
  const lists: Record<string, ListRecord> = {};
  for (const lid of new Set([...Object.keys(a.lists), ...Object.keys(b.lists)])) {
    const x = a.lists[lid], y = b.lists[lid];
    if (!x) { lists[lid] = y; continue; } if (!y) { lists[lid] = x; continue; }
    const xm: Stamp = { t: x.name.t, deviceId: x.name.deviceId }, ym: Stamp = { t: y.name.t, deviceId: y.name.deviceId };
    const name = cmp(xm, ym) >= 0 ? x.name : y.name;
    const life = best({ t: x.t, d: x.d, deviceId: x.deviceId }, { t: y.t, d: y.d, deviceId: y.deviceId });
    lists[lid] = { name, t: life.t, deviceId: life.deviceId, ...(life.d ? { d: true as const } : {}), items: mergeMap(x.items, y.items) };
  }
  const extras: SyncState["extras"] = {};
  for (const folder of new Set([...Object.keys(a.extras), ...Object.keys(b.extras)])) extras[folder] = mergeMap(a.extras[folder] ?? {}, b.extras[folder] ?? {});
  return { deviceId: a.deviceId.localeCompare(b.deviceId) <= 0 ? a.deviceId : b.deviceId, clock: Math.max(a.clock, b.clock), liked: mergeMap(a.liked, b.liked), lists, extras };
}
export function view(s: SyncState): View {
  const liked = Object.entries(s.liked).filter(([, x]) => !x.d).sort(([ka, a], [kb, b]) => b.t - a.t || ka.localeCompare(kb)).map(([k]) => k);
  const lists: Record<string, string[]> = {};
  const used = new Set<string>();
  for (const [lid, l] of Object.entries(s.lists).filter(([, x]) => !x.d).sort(([a], [b]) => a.localeCompare(b))) {
    const base = l.name.v; let name = base, n = 2; while (used.has(name)) name = `${base} (${n++})`; used.add(name);
    lists[name] = Object.entries(l.items).filter(([, x]) => !x.d).sort(([ka, a], [kb, b]) => a.t - b.t || ka.localeCompare(kb)).map(([k]) => k);
  }
  const extras: View["extras"] = {};
  for (const [folder, items] of Object.entries(s.extras)) { const vals = Object.entries(items).filter(([, x]) => !x.d).sort(([ka, a], [kb, b]) => a.t - b.t || ka.localeCompare(kb)).map(([k]) => k); if (vals.length) extras[folder] = vals; }
  return { liked, lists, extras };
}
export type Tick = (state: SyncState, now?: number) => { t: number; deviceId: string };
export const tick: Tick = (s, now = Date.now()) => ({ t: (s.clock = Math.max(now, s.clock + 1)), deviceId: s.deviceId });
export function likeToggle(s: SyncState, key: string, now?: number): SyncState { const present = !!s.liked[key] && !s.liked[key].d; const c = { ...s, liked: { ...s.liked }, clock: s.clock }; c.liked[key] = { ...tick(c, now), ...(present ? { d: true as const } : {}) }; return c; }
export function listCreate(s: SyncState, lid: string, name: string, now?: number): SyncState { const c = { ...s, lists: { ...s.lists } }; const q = tick(c, now); c.lists[lid] = { name: { v: name, ...q }, ...q, items: {} }; return c; }
export function listRename(s: SyncState, lid: string, name: string, now?: number): SyncState { const old = s.lists[lid]; if (!old) return s; const c = { ...s, lists: { ...s.lists } }, q = tick(c, now); c.lists[lid] = { ...old, name: { v: name, ...q } }; return c; }
export function listDelete(s: SyncState, lid: string, now?: number): SyncState { const old = s.lists[lid]; if (!old) return s; const c = { ...s, lists: { ...s.lists } }; c.lists[lid] = { ...old, ...tick(c, now), d: true }; return c; }
function itemChange(s: SyncState, lid: string, key: string, remove: boolean, now?: number): SyncState { const old = s.lists[lid]; if (!old) return s; const c = { ...s, lists: { ...s.lists } }; c.lists[lid] = { ...old, items: { ...old.items, [key]: { ...tick(c, now), ...(remove ? { d: true as const } : {}) } } }; return c; }
export const listAdd = (s: SyncState, lid: string, key: string, now?: number) => itemChange(s, lid, key, false, now);
export const listRemove = (s: SyncState, lid: string, key: string, now?: number) => itemChange(s, lid, key, true, now);
function extrasChange(s: SyncState, folder: string, key: string, remove: boolean, now?: number): SyncState { const c = { ...s, extras: { ...s.extras, [folder]: { ...(s.extras[folder] ?? {}) } } }; c.extras[folder][key] = { ...tick(c, now), ...(remove ? { d: true as const } : {}) }; return c; }
/** Bir klasör playlist'ine birden çok şarkıyı tek adımda ekler (yalnız eksik olanlar damgalanır, sıra korunur). */
export function extrasAddMany(s: SyncState, folder: string, keys: string[], now?: number): SyncState {
  const have = s.extras[folder] ?? {};
  const missing = keys.filter((k) => !have[k] || have[k].d);
  if (!missing.length) return s;
  const c = { ...s, extras: { ...s.extras, [folder]: { ...have } } };
  for (const k of missing) c.extras[folder][k] = { ...tick(c, now) };
  return c;
}
export const extrasAdd = (s: SyncState, folder: string, key: string, now?: number) => extrasChange(s, folder, key, false, now);
export const extrasRemove = (s: SyncState, folder: string, key: string, now?: number) => extrasChange(s, folder, key, true, now);
export function prune(s: SyncState, now = Date.now()): SyncState {
  const fresh = (x: Stamp) => !x.d || now - x.t < DAY90;
  const liked = Object.fromEntries(Object.entries(s.liked).filter(([, x]) => fresh(x)));
  const lists: SyncState["lists"] = {};
  for (const [id, l] of Object.entries(s.lists)) { const items = Object.fromEntries(Object.entries(l.items).filter(([, x]) => fresh(x))); if (fresh({ t: l.t, d: l.d, deviceId: l.deviceId }) || Object.keys(items).length) lists[id] = { ...l, items }; }
  const extras: SyncState["extras"] = {}; for (const [f, m] of Object.entries(s.extras)) extras[f] = Object.fromEntries(Object.entries(m).filter(([, x]) => fresh(x)));
  return { ...s, liked, lists, extras };
}
export function toWire(s: SyncState): string { return JSON.stringify({ v: 1, state: s }); }
export function fromWire(json: string): SyncState | null {
  try { if (typeof json !== "string" || json.length > MAX_WIRE) return null; const w = JSON.parse(json); if (w?.v !== 1 || !w.state || typeof w.state.deviceId !== "string" || !Number.isFinite(w.state.clock) || !w.state.liked || !w.state.lists || !w.state.extras) return null;
    const s = w.state as SyncState; const valid = (x: any): boolean => x && Number.isFinite(x.t) && typeof x.deviceId === "string" && (x.d === undefined || x.d === true);
    for (const v of Object.values(s.liked)) if (!valid(v)) return null;
    for (const l of Object.values(s.lists)) { if (!valid({ t: l.t, d: l.d, deviceId: l.deviceId }) || typeof l.name?.v !== "string" || !valid({ t: l.name.t, deviceId: l.name.deviceId }) || !l.items) return null; for (const x of Object.values(l.items)) if (!valid(x)) return null; }
    for (const m of Object.values(s.extras)) { if (!m || typeof m !== "object") return null; for (const x of Object.values(m)) if (!valid(x)) return null; }
    return s;
  } catch { return null; }
}
export function migrateLegacy(deviceId: string, liked: string[], lists: Record<string, string[]>, extras: Record<string, string[]>, start = 1): SyncState {
  const s = emptyState(deviceId); let t = start;
  for (const k of [...liked].reverse()) s.liked[k] = { t: t++, deviceId };
  for (const [name, keys] of Object.entries(lists)) { const lid = `${deviceId}:${t}`; const born = t++; const items: Record<string, Stamp> = {}; for (const k of keys) items[k] = { t: t++, deviceId }; s.lists[lid] = { name: { v: name, t: born, deviceId }, t: born, deviceId, items }; }
  for (const [folder, keys] of Object.entries(extras)) { s.extras[folder] = {}; for (const k of keys) s.extras[folder][k] = { t: t++, deviceId }; }
  s.clock = t; return s;
}
