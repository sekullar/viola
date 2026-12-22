import type { LocalTrack } from "./native";
import type { SearchResult } from "./discover";

/**
 * Akıştan (indirmeden) çalan şarkının bilgisi. Native durum yalnızca mediaId (= SearchResult.id) bildirir; başlık,
 * sanatçı ve kapak bu depodan gelir. Son birkaç kayıt tutulur, uygulama yeniden açılınca da mini oynatıcı kaybolmaz.
 */
const KEY = "viola.remote.recent";
const MAX = 8;

type Remote = Pick<SearchResult, "id" | "title" | "artist" | "durationMs" | "cover">;
let list: Remote[] = (() => {
  try {
    const v = localStorage.getItem(KEY);
    return v ? (JSON.parse(v) as Remote[]) : [];
  } catch {
    return [];
  }
})();

export function rememberRemote(r: Remote) {
  list = [{ id: r.id, title: r.title, artist: r.artist, durationMs: r.durationMs, cover: r.cover }, ...list.filter((x) => x.id !== r.id)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* yok say */
  }
}

export function getRemote(id: string): Remote | undefined {
  return list.find((x) => x.id === id);
}

/** Akış şarkısını oynatıcının anladığı şarkı biçimine çevirir (uri boş: yerel dosyası yok). */
export function remoteAsTrack(id: string): LocalTrack | null {
  const r = getRemote(id);
  if (!r) return null;
  return { id: r.id, title: r.title, artist: r.artist, album: "", durationMs: r.durationMs, albumId: 0, uri: "", path: "" };
}
