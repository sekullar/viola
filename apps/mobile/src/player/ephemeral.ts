import type { LocalTrack } from "./native";

/**
 * Bilgisayardan akan geçici şarkılar (PRESENCE_SPEC.md bölüm 9). Yalnız çalma kuyruğunda yaşarlar: kütüphaneye, beğenilere,
 * playlistlere, eşitleme verisine ve kayıtlı oturuma yazılmazlar. Bilgileri Android tarafından (PcStreams) gelir.
 */
const PREFIX = "pc:";
export type PcTrackInfo = { id: string; title: string; artist: string; durationMs: number };

export const isEphemeral = (t: { id: string }): boolean => t.id.startsWith(PREFIX);
/** Kalıcı oturuma yazılabilecek kuyruk kimlikleri. */
export const persistentIds = (ids: readonly string[]): string[] => ids.filter((id) => !isEphemeral({ id }));

const known = new Map<string, LocalTrack>();

/** Aynı şarkı için hep aynı nesne döner; kapağı yeniden istenmesin. */
export function rememberEphemeral(infos: readonly PcTrackInfo[]): void {
  for (const t of infos) {
    if (!isEphemeral(t) || known.has(t.id)) continue;
    known.set(t.id, {
      id: t.id, title: t.title, artist: t.artist, album: "", durationMs: t.durationMs, albumId: 0,
      uri: `violapc://track/${t.id.slice(PREFIX.length)}`, path: "",
    });
  }
}
export const ephemeralTrack = (id: string): LocalTrack | null => known.get(id) ?? null;
