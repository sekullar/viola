import { useEffect, useState } from "react";

/** Şarkı sözleri: LRCLIB (ücretsiz, anahtarsız). Senkronlu söz varsa satır satır, yoksa düz metin. */
export type LyricLine = { t: number; text: string }; // t: ms
export type Lyrics = { synced: LyricLine[] | null; plain: string | null } | "none";

const KEY = "viola.lyrics.v1";
const MAX = 40;
type Entry = { k: string; v: Lyrics };
let cache: Entry[] | null = null;
function getCache(): Entry[] {
  if (!cache) {
    try {
      cache = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Entry[];
    } catch {
      cache = [];
    }
  }
  return cache;
}
const mem = new Map<string, Promise<Lyrics>>();

function remember(k: string, v: Lyrics) {
  cache = [{ k, v }, ...getCache().filter((e) => e.k !== k)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* dolu: yok say */
  }
}

/** YouTube başlıklarındaki gürültüyü temizler: "(Official Video)", "[HD]", "- Topic" vb. */
export function cleanTitle(s: string) {
  return s
    .replace(/\s*[([][^)\]]*(official|video|audio|lyrics?|sözler|clip|klip|hd|4k|slowed|reverb|remaster)[^)\]]*[)\]]/gi, "")
    .replace(/\s*-\s*topic$/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function parseLrc(lrc: string): LyricLine[] {
  const out: LyricLine[] = [];
  for (const raw of lrc.split("\n")) {
    const m = raw.match(/^((?:\[\d+:\d+(?:\.\d+)?\])+)\s*(.*)$/);
    if (!m) continue;
    const text = m[2].trim();
    for (const tm of m[1].matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) out.push({ t: Math.round((Number(tm[1]) * 60 + Number(tm[2])) * 1000), text });
  }
  return out.sort((a, b) => a.t - b.t);
}

type Hit = { syncedLyrics?: string | null; plainLyrics?: string | null; instrumental?: boolean; duration?: number };

function toLyrics(h: Hit | undefined): Lyrics {
  if (!h || h.instrumental) return "none";
  const synced = h.syncedLyrics ? parseLrc(h.syncedLyrics) : null;
  const plain = h.plainLyrics?.trim() || null;
  if (!synced?.length && !plain) return "none";
  return { synced: synced?.length ? synced : null, plain };
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  try {
    const r = await fetch(url, { signal });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

async function fetchLyrics(title: string, artist: string, durationMs: number): Promise<Lyrics> {
  const attempts: Array<[string, string]> = [[cleanTitle(title), artist.split(/,|&| x /i)[0].trim()]];
  const dash = cleanTitle(title).match(/^(.+?)\s+-\s+(.+)$/);
  if (dash) attempts.push([dash[2], dash[1]]);
  for (const [t, a] of attempts) {
    const q = new URLSearchParams({ track_name: t, artist_name: a });
    if (durationMs > 0) q.set("duration", String(Math.round(durationMs / 1000)));
    const hit = await getJson<Hit>(`https://lrclib.net/api/get?${q}`);
    if (hit) {
      const l = toLyrics(hit);
      if (l !== "none") return l;
    }
  }
  // Tam eşleşme yoksa aramadan, süresi en yakın olanı al.
  for (const [t, a] of attempts) {
    const list = await getJson<Hit[]>(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: t, artist_name: a })}`);
    if (!list?.length) continue;
    const ds = durationMs / 1000;
    const best = [...list]
      .filter((h) => h.syncedLyrics || h.plainLyrics)
      .sort((x, y) => Math.abs((x.duration ?? 0) - ds) - Math.abs((y.duration ?? 0) - ds))[0];
    if (best && (ds <= 0 || Math.abs((best.duration ?? 0) - ds) <= 8)) {
      const l = toLyrics(best);
      if (l !== "none") return l;
    }
  }
  return "none";
}

export function loadLyrics(title: string, artist: string, durationMs: number): Promise<Lyrics> {
  const k = `${title}|${artist}`.toLowerCase();
  const hit = getCache().find((e) => e.k === k);
  if (hit) return Promise.resolve(hit.v);
  let p = mem.get(k);
  if (!p) {
    p = fetchLyrics(title, artist, durationMs).then((v) => {
      mem.delete(k);
      // Ağ hatasını da "yok" saymamak için yalnız bulunanı kalıcı sakla.
      if (v !== "none") remember(k, v);
      return v;
    });
    mem.set(k, p);
  }
  return p;
}

export function useLyrics(title: string | undefined, artist: string | undefined, durationMs: number) {
  const [state, setState] = useState<{ key: string; v: Lyrics | "loading" }>({ key: "", v: "loading" });
  const key = title ? `${title}|${artist}` : "";
  useEffect(() => {
    if (!title) return;
    let live = true;
    setState({ key, v: "loading" });
    void loadLyrics(title, artist ?? "", durationMs).then((v) => live && setState({ key, v }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state.key === key ? state.v : "loading";
}
