import { useCallback, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { LocalTrack, PlayerState } from "../../mobile/src/player/native";
import {
  PRESENCE_QUEUE_MAX,
  PROTOCOL_VERSION,
  STREAM_TICKETS,
  asObject,
  beginClaim,
  findUpcoming,
  keyOf,
  libraryReply,
  libraryRev,
  mustYield,
  observeClaim,
  parsePeerSnapshot,
  parseReply,
  resolveQueue,
  streamInfo,
  type ClaimState,
  type LibraryRow,
  type PeerReply,
  type StreamInfo,
} from "../../mobile/src/player/remote/logic";
import { connectPeer, localQueueChanged, setPeerOnline, setPeerSnapshot } from "../../mobile/src/player/remote/store";
import {
  ViolaPlayer,
  getCurrentTrack,
  getDesktopVolume,
  getLibrarySnapshot,
  getUpcomingTracks,
  setDesktopVolume,
  subscribeDesktopVolume,
} from "./native-desktop";
import { getSyncStatus, subscribeSyncStatus, type SyncStatus } from "./sync-desktop";
import {
  buildPresenceMessage,
  decidePresenceSend,
  parsePeerRequest,
  type ParsedPeerRequest,
  type PresenceThrottleState,
  type PresenceWireMessage,
} from "./engine/presence";

/**
 * Tek oynatıcının masaüstü taşıyıcısı (PRESENCE_SPEC.md): bu bilgisayarın durumunu telefona yollar, telefondan gelen
 * istekleri uygular ve telefonun durumunu ortak depoya (remote/store) aktarır.
 */
const PRESENCE_KEY = "viola.devices.presence";
const CLAIM_KEY = "viola.playback.claim";
const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function readPresenceEnabled(): boolean {
  try {
    const v = localStorage.getItem(PRESENCE_KEY);
    return v !== "0" && v !== "false";
  } catch {
    return true;
  }
}

let enabled = readPresenceEnabled();
let phoneixActive = false;
let statusLoaded = false;
let lastRemoteT = 0;
let lastSent: PresenceThrottleState | null = null;
let pendingMessage: PresenceWireMessage | null = null;
let deferTimer: ReturnType<typeof setTimeout> | undefined;
let closeNotified = false;
let initialized = false;

const enabledSubs = new Set<() => void>();
function subscribeEnabled(cb: () => void) {
  enabledSubs.add(cb);
  return () => {
    enabledSubs.delete(cb);
  };
}

// ---------------------------------------------------------------- tek kaynak kimliği

let claim: ClaimState = (() => {
  try {
    const o = asObject(localStorage.getItem(CLAIM_KEY));
    return { mine: Number(o?.mine) || 0, seen: Number(o?.seen) || 0 };
  } catch {
    return { mine: 0, seen: 0 };
  }
})();
function setClaim(next: ClaimState) {
  if (next === claim) return;
  claim = next;
  try {
    localStorage.setItem(CLAIM_KEY, JSON.stringify(next));
  } catch {
    /* yok say */
  }
}

let wasPlaying = false;
let silentSince = 0;
function trackPlaying(playing: boolean) {
  if (playing === wasPlaying) return;
  wasPlaying = playing;
  if (playing) setClaim(beginClaim(claim, Date.now() - silentSince));
  else silentSince = Date.now();
}

// ---------------------------------------------------------------- durum gönderme

function clearDeferred() {
  if (deferTimer !== undefined) {
    clearTimeout(deferTimer);
    deferTimer = undefined;
  }
  pendingMessage = null;
}

function sendRawPresence(message: PresenceWireMessage, nowMs: number) {
  lastSent = { message, sentAt: nowMs };
  if (!inTauri) return;
  void invoke<string>("phoneix_send", { data: JSON.stringify(message) }).catch(() => {});
}

function flushDeferred() {
  deferTimer = undefined;
  const msg = pendingMessage;
  pendingMessage = null;
  if (!msg || !enabled || !phoneixActive) return;
  const now = Date.now();
  sendRawPresence({ ...msg, t: now }, now);
}

function handlePlayerState(state: PlayerState, force: boolean) {
  trackPlaying(state.hasQueue && state.playing);
  if (!inTauri || !enabled || !phoneixActive) return;
  const now = Date.now();
  const track = state.hasQueue ? getCurrentTrack() : null;
  const msg = buildPresenceMessage(
    {
      hasTrack: Boolean(track),
      playing: state.playing,
      title: track?.title,
      artist: track?.artist,
      positionMs: state.positionMs,
      durationMs: state.durationMs,
      queue: getUpcomingTracks(PRESENCE_QUEUE_MAX).map((t) => ({ title: t.title, artist: t.artist, key: keyOf(t) })),
      volume: getDesktopVolume(),
      claim: claim.mine,
      v: PROTOCOL_VERSION,
    },
    now,
  );
  const decision = decidePresenceSend(lastSent, msg, now, { force });
  if (decision.kind === "skip") {
    clearDeferred(); // bekleyen değişiklik geri alındı
    return;
  }
  if (decision.kind === "defer") {
    pendingMessage = msg;
    if (deferTimer === undefined) {
      deferTimer = setTimeout(flushDeferred, decision.waitMs);
    }
    return;
  }
  clearDeferred();
  sendRawPresence(msg, now);
}

async function pushCurrentState(force: boolean) {
  if (!inTauri || !enabled || !phoneixActive) return;
  try {
    const state = await ViolaPlayer.getState();
    handlePlayerState(state, force);
  } catch {
    /* yok say */
  }
}

function sendIdleOnClose() {
  if (closeNotified || !inTauri || !enabled || !phoneixActive) return;
  closeNotified = true;
  clearDeferred();
  const msg = buildPresenceMessage({ hasTrack: false, playing: false }, Date.now());
  sendRawPresence(msg, msg.t);
}

// ---------------------------------------------------------------- bağlantı

/**
 * Yerel köprü yalnız kendi durumunu bildirir; telefona ulaşılıp ulaşılmadığı, gelen durum mesajlarından ve (sessizken)
 * telefonun yanıtladığı küçük bir "ping" isteğinden anlaşılır.
 */
const PROBE_MS = 30_000;
let lastHeardAt = 0;
let probeFailures = 0;
let probing = false;

function heard() {
  lastHeardAt = Date.now();
  probeFailures = 0;
  setPeerOnline(enabled && phoneixActive);
}

async function probe() {
  if (probing || !inTauri || !enabled || !phoneixActive) return;
  probing = true;
  const r = await bridgeRequest({ type: "ping" }, 6000);
  probing = false;
  if (r.ok) heard();
  else if (r.error !== "timeout" || ++probeFailures >= 2) setPeerOnline(false);
}

async function bridgeRequest(payload: Record<string, unknown>, timeoutMs: number): Promise<PeerReply> {
  try {
    return parseReply(await invoke<string>("phoneix_request", { data: JSON.stringify(payload), timeoutMs }));
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

function resetPeer() {
  clearDeferred();
  lastSent = null;
  lastRemoteT = 0;
  setPeerSnapshot(null);
  setPeerOnline(false);
}

function applySyncStatus(status: SyncStatus) {
  const nextActive = status.transport === "phoneix";
  const becameActive = !phoneixActive && nextActive;
  statusLoaded = true;
  phoneixActive = nextActive;
  if (!nextActive) resetPeer();
  else if (becameActive) {
    closeNotified = false;
    lastSent = null;
    lastRemoteT = 0;
    void pushCurrentState(true);
    void probe();
  }
}

async function refreshSyncStatus(): Promise<void> {
  try {
    applySyncStatus(await getSyncStatus());
  } catch {
    statusLoaded = true;
  }
}

function setPresenceEnabled(next: boolean) {
  const value = Boolean(next);
  try {
    localStorage.setItem(PRESENCE_KEY, value ? "1" : "0");
  } catch {
    /* yok say */
  }
  if (enabled === value) return;
  enabled = value;
  enabledSubs.forEach((cb) => cb());
  if (!value) resetPeer();
  else {
    void pushCurrentState(true);
    void probe();
  }
}

async function request(payload: Record<string, unknown>, opts?: { timeoutMs?: number }): Promise<PeerReply> {
  if (!inTauri) return { ok: false, error: "notpaired" };
  if (!enabled) return { ok: false, error: "disabled" };
  if (!statusLoaded) await refreshSyncStatus();
  if (!phoneixActive) return { ok: false, error: "notpaired" };
  return bridgeRequest(payload, opts?.timeoutMs ?? 8000);
}

// ---------------------------------------------------------------- gelen istekler

async function ensureLibrary(): Promise<LocalTrack[]> {
  const cached = getLibrarySnapshot();
  if (cached.length > 0) return cached;
  try {
    const { tracks } = await ViolaPlayer.scanLocal();
    return tracks;
  } catch {
    return [];
  }
}

/** Kütüphane değişmedikçe (dizi aynı) anahtar tablosu ve paylaşılan satırlar yeniden kurulmaz. */
let shared: { source: LocalTrack[]; byKey: Map<string, LocalTrack>; rows: LibraryRow[]; rev: string } | null = null;
const sharedLibrary = async () => indexLibrary(await ensureLibrary());
function indexLibrary(source: LocalTrack[]) {
  if (shared?.source === source) return shared;
  const byKey = new Map<string, LocalTrack>();
  for (const t of source) if (!byKey.has(keyOf(t))) byKey.set(keyOf(t), t);
  const rows = source.map((t): LibraryRow => [t.artist, t.title, Math.round(t.durationMs / 1000)]);
  shared = { source, byKey, rows, rev: libraryRev(rows) };
  return shared;
}

/**
 * Telefonda olmayan şarkıların akış bilgileri (PRESENCE_SPEC.md bölüm 9), verilen sırayla. Yalnız ilk birkaçına jeton alınır;
 * kalanların jetonunu telefon sırası yaklaşınca ister. İlk şarkı akıtılamıyorsa hata döner.
 */
async function openStreams(keys: string[]): Promise<{ ok: true; infos: StreamInfo[] } | { ok: false; error: string }> {
  const { byKey } = await sharedLibrary();
  const tracks = keys.map((k) => byKey.get(k)).filter((t): t is LocalTrack => !!t);
  if (!tracks.length) return { ok: false, error: "notfound" };
  try {
    const { bases, tokens } = await invoke<{ bases: string[]; tokens: Record<string, string> }>("stream_open", {
      ids: tracks.slice(0, STREAM_TICKETS).map((t) => t.id),
    });
    if (!tokens[tracks[0].id]) return { ok: false, error: "streamfile" };
    return { ok: true, infos: tracks.map((t) => streamInfo(t, bases, tokens[t.id])) };
  } catch (e) {
    return { ok: false, error: e === "streamlan" ? "streamlan" : "failed" };
  }
}

/** reason: "library" (şarkı bu bilgisayarda yok) ya da "queue" (kuyrukta artık yok). */
const notFound = (reason: "library" | "queue"): PeerReply => ({ ok: false, error: "notfound", reason });
const OK: PeerReply = { ok: true };

async function startQueue(key: string, keys: string[], positionMs: number, play: boolean): Promise<PeerReply> {
  const { source, byKey } = await sharedLibrary();
  const hit = byKey.get(key);
  if (!hit) return notFound("library");
  const q = keys.length > 0 ? resolveQueue(byKey, key, keys)! : { tracks: source, index: source.indexOf(hit) };
  await ViolaPlayer.setQueue({ tracks: q.tracks, index: q.index, play, positionMs });
  return OK;
}

async function runRequest(req: ParsedPeerRequest): Promise<PeerReply> {
  if (req.type === "handoff") return startQueue(req.trackKey, req.queue, req.positionMs, req.play);
  switch (req.action) {
    case "toggle":
      if ((await ViolaPlayer.getState()).playing) await ViolaPlayer.pause();
      else await ViolaPlayer.play();
      return OK;
    case "play":
      await ViolaPlayer.play();
      return OK;
    case "pause":
      await ViolaPlayer.pause();
      return OK;
    case "next":
      await ViolaPlayer.next();
      return OK;
    case "previous":
      await ViolaPlayer.previous();
      return OK;
    case "seek":
      await ViolaPlayer.seek({ positionMs: req.value });
      return OK;
    case "volume":
      setDesktopVolume(req.value);
      return OK;
    case "playTrack":
      return startQueue(req.key, req.queue, 0, true);
    case "queueAdd":
    case "queueNext": {
      const track = (await sharedLibrary()).byKey.get(req.key);
      if (!track) return notFound("library");
      await ViolaPlayer.addItem({ track, next: req.action === "queueNext" });
      return OK;
    }
    case "skipTo": {
      const { index } = await ViolaPlayer.getQueue();
      const offset = findUpcoming(getUpcomingTracks(Infinity).map(keyOf), req.key, req.offset);
      if (offset < 0) return notFound("queue");
      await ViolaPlayer.skipTo({ index: index + offset });
      return OK;
    }
    case "stream": {
      const r = await openStreams(req.keys);
      return r.ok ? { ok: true, streams: r.infos.filter((i) => i.url) } : { ok: false, error: r.error };
    }
    case "library": {
      const { rows, rev } = await sharedLibrary();
      return libraryReply(rows, rev, req.page, req.since);
    }
  }
}

async function handlePeerRequest(id: string, rawData: string): Promise<void> {
  let reply: PeerReply;
  let changed = false;
  if (!enabled) reply = { ok: false, error: "disabled" };
  else if (statusLoaded && !phoneixActive) reply = { ok: false, error: "notpaired" };
  else {
    const req = parsePeerRequest(rawData);
    if ("error" in req) reply = { ok: false, error: req.error };
    else {
      reply = await runRequest(req).catch((): PeerReply => ({ ok: false, error: "failed" }));
      changed = reply.ok && !(req.type === "cmd" && (req.action === "library" || req.action === "stream"));
    }
  }
  // Yanıt yetişmezse (5 sn) Rust tarafı "busy" döner.
  await invoke("peer_reply", { id, data: JSON.stringify(reply) }).catch(() => {});
  if (changed) {
    localQueueChanged();
    void pushCurrentState(true);
  }
}

async function handlePeerPresence(payload: string) {
  if (!enabled || (statusLoaded && !phoneixActive)) return;
  const snapshot = parsePeerSnapshot(payload, Date.now());
  if (!snapshot) return;
  const remoteT = Number(asObject(payload)?.t) || 0;
  if (remoteT > 0 && remoteT < lastRemoteT) return; // sırası karışmış eski mesaj
  if (remoteT > 0) lastRemoteT = remoteT;
  heard();
  setClaim(observeClaim(claim, snapshot.claim));
  if (snapshot.playing && mustYield(claim, snapshot.claim, "pc") && (await ViolaPlayer.getState()).playing) await ViolaPlayer.pause();
  setPeerSnapshot(snapshot);
}

export function initPresence(): void {
  if (initialized || !inTauri) return;
  initialized = true;
  connectPeer({
    peer: "phone",
    request,
    recheck: () => void probe(),
    stream: { can: (key) => indexLibrary(getLibrarySnapshot()).byKey.has(key), open: openStreams },
  });

  void ViolaPlayer.addListener("state", (state) => {
    handlePlayerState(state, false);
  });
  subscribeDesktopVolume(() => void pushCurrentState(false));

  subscribeSyncStatus(applySyncStatus);
  void refreshSyncStatus();
  setInterval(() => {
    if (!document.hidden && Date.now() - lastHeardAt > PROBE_MS - 5000) void probe();
  }, PROBE_MS);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastHeardAt > PROBE_MS) void probe();
  });

  void listen<string>("peer-presence", ({ payload }) => void handlePeerPresence(payload));
  void listen<{ id: string; data: string }>("peer-request", ({ payload }) => {
    void handlePeerRequest(payload.id, payload.data);
  });

  window.addEventListener("beforeunload", sendIdleOnClose);
  window.addEventListener("pagehide", sendIdleOnClose);
}

export function usePresenceEnabled(): [boolean, (v: boolean) => void] {
  const value = useSyncExternalStore(
    subscribeEnabled,
    () => enabled,
    () => true,
  );
  const setter = useCallback((v: boolean) => {
    setPresenceEnabled(v);
  }, []);
  return [value, setter];
}
