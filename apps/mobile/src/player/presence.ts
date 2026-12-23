import { useCallback, useMemo, useSyncExternalStore } from "react";
import { usePlayer } from "./PlayerProvider";
import { ViolaSync, refreshSyncState, useSyncState, type PeerAction, type RawPeerPresence } from "./syncClient";
import { trackKey } from "./userData";

/**
 * Cihazlar arası oynatma durumu ve uzaktan kumanda istemcisi (PRESENCE_SPEC.md, telefon tarafı).
 * Yalnız Phoneix taşıyıcısı etkinken (transport === "phoneix") çalışır; aksi durumda sessiz no-op'tur.
 */
export type PeerPresence = {
  device: "phone" | "pc";
  idle: boolean;
  playing: boolean;
  title: string;
  artist: string;
  trackKey: string;
  positionMs: number;
  durationMs: number;
  receivedAt: number;
  playedLocalKnown: boolean;
} | null;

export type PeerLink = { pcOnline: boolean; via: "lan" | "tailscale" | "offline"; metered: boolean; fileSend: boolean };

type StoreSnapshot = {
  enabled: boolean;
  transport: "lan" | "phoneix" | "";
  raw: RawPeerPresence | null;
  /** Phoneix köprüsünün bağlantı durumu; bilinmiyorsa null. */
  link: PeerLink | null;
};

let snap: StoreSnapshot = { enabled: true, transport: "", raw: null, link: null };
let initialized = false;
let loaded = false;
let inflightRefresh: Promise<void> | null = null;
const subs = new Set<() => void>();

function update(patch: Partial<StoreSnapshot>) {
  const next: StoreSnapshot = { ...snap, ...patch };
  if (next.enabled === snap.enabled && next.transport === snap.transport && next.raw === snap.raw && next.link === snap.link) return;
  snap = next;
  subs.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

async function refreshPresence(): Promise<void> {
  if (inflightRefresh) return inflightRefresh;
  inflightRefresh = (async () => {
    try {
      const r = await ViolaSync.presenceGet();
      loaded = true;
      const transport = r.transport ?? "";
      const enabled = typeof r.enabled === "boolean" ? r.enabled : true;
      const raw = transport === "phoneix" && enabled ? (r.presence ?? null) : null;
      update({ enabled, transport, raw });
    } catch {
      // Tarayıcı / eklenti yok: sessiz no-op
      loaded = true;
      update({ transport: "", raw: null });
    } finally {
      inflightRefresh = null;
    }
  })();
  return inflightRefresh;
}

const LINK_POLL_MS = 10_000;
let inflightLink: Promise<void> | null = null;
/** Bilgisayar bağlantısını Phoneix'ten sorar; kopmuşsa uzak durum silinir (şerit kaybolur). */
async function refreshLink(): Promise<void> {
  if (inflightLink) return inflightLink;
  inflightLink = (async () => {
    try {
      const r = await ViolaSync.linkStatus();
      const prev = snap.link;
      const link: PeerLink = { pcOnline: !!r.pcOnline, via: r.via ?? "offline", metered: !!r.metered, fileSend: !!r.fileSend };
      const same = prev && prev.pcOnline === link.pcOnline && prev.via === link.via && prev.metered === link.metered && prev.fileSend === link.fileSend;
      update({ link: same ? prev : link, ...(link.pcOnline ? {} : { raw: null }) });
    } catch {
      /* eklenti yok */
    } finally {
      inflightLink = null;
    }
  })();
  return inflightLink;
}

function ensureInit(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  void refreshPresence();
  void refreshSyncState();
  void ViolaSync.addListener("peerPresence", (e) => {
    const p = e?.presence ?? null;
    if (p) {
      update({ raw: p, transport: "phoneix", link: snap.link && snap.link.pcOnline ? snap.link : { pcOnline: true, via: snap.link?.via === "tailscale" ? "tailscale" : "lan", metered: snap.link?.metered ?? false, fileSend: snap.link?.fileSend ?? false } });
    } else {
      update({ raw: null });
      void refreshPresence();
    }
  }).catch(() => {});
  void ViolaSync.addListener("phoneixPaired", () => {
    void refreshPresence();
  }).catch(() => {});
  void refreshLink();
  setInterval(() => {
    if (!document.hidden && snap.transport === "phoneix") void refreshLink();
  }, LINK_POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      void refreshPresence();
      void refreshLink();
    }
  });
}

async function isPhoneixActive(): Promise<boolean> {
  ensureInit();
  if (!loaded) await refreshPresence();
  return snap.enabled && snap.transport === "phoneix";
}

/** Karşı cihazın (bilgisayar) son oynatma durumunu döndürür; bağlı değil / durum yok / ayar kapalıysa null. */
export function usePeerPresence(): PeerPresence {
  ensureInit();
  const s = useSyncExternalStore(subscribe, () => snap);
  const sync = useSyncState();
  const { library } = usePlayer();

  const knownKeys = useMemo(() => {
    const set = new Set<string>();
    for (const t of library) set.add(trackKey(t));
    return set;
  }, [library]);

  const transport = sync.transport || s.transport;

  return useMemo<PeerPresence>(() => {
    if (!s.enabled || transport !== "phoneix" || !s.raw) return null;
    if (s.link && !s.link.pcOnline) return null;
    const p = s.raw;
    const idle = !!p.idle;
    const key = idle ? "" : (p.trackKey ?? "");
    return {
      device: "pc",
      idle,
      playing: !idle && !!p.playing,
      title: idle ? "" : (p.title ?? ""),
      artist: idle ? "" : (p.artist ?? ""),
      trackKey: key,
      positionMs: idle ? 0 : Math.max(0, Number(p.positionMs) || 0),
      durationMs: idle ? 0 : Math.max(0, Number(p.durationMs) || 0),
      receivedAt: Number(p.receivedAt) || 0,
      playedLocalKnown: !idle && key.length > 0 && knownKeys.has(key.toLowerCase()),
    };
  }, [s.enabled, transport, s.raw, s.link, knownKeys]);
}

/** Karşı cihaza (bilgisayar) oynatma komutu yollar. Phoneix etkin değilse veya başarısızsa false. */
export async function peerCommand(action: PeerAction, value?: number): Promise<boolean> {
  if (!(await isPhoneixActive())) return false;
  try {
    const opts = value === undefined ? { action } : { action, value };
    const r = await ViolaSync.peerCommand(opts);
    return !!r?.ok;
  } catch {
    return false;
  }
}

/** Karşı cihazın çaldığı şarkıyı burada (telefonda) başlatır ve karşı cihazı duraklatır. */
export async function handoffFromPeer(): Promise<{ ok: boolean; error?: string }> {
  ensureInit();
  if (!loaded) await refreshPresence();
  if (!snap.enabled) return { ok: false, error: "disabled" };
  if (snap.transport !== "phoneix") return { ok: false, error: "notpaired" };
  const p = snap.raw;
  if (!p || p.idle || !p.trackKey) return { ok: false, error: "notfound" };
  const elapsed = p.playing && p.receivedAt > 0 ? Math.max(0, Date.now() - p.receivedAt) : 0;
  const basePos = Math.max(0, Number(p.positionMs) || 0);
  const dur = Math.max(0, Number(p.durationMs) || 0);
  const positionMs = dur > 0 ? Math.min(dur, basePos + elapsed) : basePos + elapsed;
  try {
    const r = await ViolaSync.handoffFromPeer({ trackKey: p.trackKey, positionMs, play: true });
    return r?.ok ? { ok: true } : { ok: false, error: r?.error || "failed" };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

/** "Cihazlar arası oynatma" ayarı (SharedPreferences viola.devices.presence, varsayılan açık). */
export function usePresenceEnabled(): [boolean, (v: boolean) => void] {
  ensureInit();
  const on = useSyncExternalStore(subscribe, () => snap.enabled);
  const setOn = useCallback((v: boolean) => {
    const next = !!v;
    update(next ? { enabled: true } : { enabled: false, raw: null });
    void ViolaSync.setPresenceEnabled({ enabled: next })
      .then((r) => {
        if (typeof r?.enabled === "boolean") update({ enabled: r.enabled });
        if (next) void refreshPresence();
      })
      .catch(() => {
        /* eklenti yok (tarayıcı) */
      });
  }, []);
  return [on, setOn];
}

/** Phoneix köprüsünün bağlantı bilgisi (bilgisayar çevrimiçi mi, yerel ağ mı, mobil veri mi); bilinmiyorsa null. */
export function usePeerLink(): PeerLink | null {
  ensureInit();
  return useSyncExternalStore(subscribe, () => snap.link);
}
