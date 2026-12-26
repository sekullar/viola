import { useEffect, useMemo, useState } from "react";
import type { LocalTrack } from "../native";
import { peerPosition, type PeerSnapshot } from "./logic";
import { useRemote } from "./store";

/** Karşı cihazdaki şarkıyı arayüzün beklediği şarkı biçimine çevirir (uri boş: bu cihazda dosyası yok). */
export function peerAsTrack(t: { key: string; title: string; artist: string; durationMs?: number }): LocalTrack {
  return { id: `peer:${t.key}`, title: t.title, artist: t.artist, album: "", durationMs: t.durationMs ?? 0, albumId: 0, uri: "", path: "" };
}
export const isPeerTrack = (t: LocalTrack): boolean => t.id.startsWith("peer:");

export type PeerPlayback = {
  snapshot: PeerSnapshot | null;
  /** Orada çalan şarkı; aynı şarkı bu cihazda da varsa yerel kaydı (kapak ve satır vurgusu için). */
  track: LocalTrack | null;
  positionMs: number;
};

/** Etkin çıkış karşı cihazken oradaki çalma durumu; çıkış bu cihazsa null. Konum yerelde ilerletilir. */
export function usePeerPlayback(byKey: ReadonlyMap<string, LocalTrack>): PeerPlayback | null {
  const { output, peer } = useRemote();
  const active = output === "peer";
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    if (!peer?.playing) return;
    const t = setInterval(() => !document.hidden && setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [active, peer]);

  const key = peer && !peer.idle ? peer.trackKey : "";
  const title = peer?.title ?? "";
  const artist = peer?.artist ?? "";
  const track = useMemo(
    () => (active && key ? byKey.get(key) ?? peerAsTrack({ key, title: title || "Bilinmeyen şarkı", artist }) : null),
    [active, key, title, artist, byKey],
  );

  if (!active) return null;
  return { snapshot: peer, track, positionMs: peer ? peerPosition(peer, Math.max(now, peer.receivedAt)) : 0 };
}
