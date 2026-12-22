import { useCallback, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { LocalTrack, PlayerState } from "../../mobile/src/player/native";
import {
  ViolaPlayer,
  getCurrentTrack,
  getLibrarySnapshot,
  setDesktopVolume,
  subscribeLibrary,
} from "./native-desktop";
import { getSyncStatus, subscribeSyncStatus, type SyncStatus } from "./sync-desktop";
import {
  buildPresenceMessage,
  decidePresenceSend,
  extrapolatePositionMs,
  findTrackByKey,
  hasTrackKey,
  parseBridgeReply,
  parsePeerRequest,
  parsePresenceMessage,
  type PeerCommandAction,
  type PeerPresence,
  type PresenceThrottleState,
  type PresenceWireMessage,
} from "./engine/presence";

export type { PeerPresence };

const PRESENCE_KEY = "viola.devices.presence";
const REQUEST_TIMEOUT_MS = 8000;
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
let peerPresence: PeerPresence = null;
let phoneixActive = false;
let statusLoaded = false;
let lastRemoteT = 0;
let lastSent: PresenceThrottleState | null = null;
let pendingMessage: PresenceWireMessage | null = null;
let deferTimer: ReturnType<typeof setTimeout> | undefined;
let closeNotified = false;
let initialized = false;

const presenceSubs = new Set<() => void>();
const enabledSubs = new Set<() => void>();

function notifyPresence() {
  presenceSubs.forEach((cb) => cb());
}
function notifyEnabled() {
  enabledSubs.forEach((cb) => cb());
}
function subscribePresence(cb: () => void) {
  presenceSubs.add(cb);
  return () => {
    presenceSubs.delete(cb);
  };
}
function subscribeEnabled(cb: () => void) {
  enabledSubs.add(cb);
  return () => {
    enabledSubs.delete(cb);
  };
}

function setPeerPresence(next: PeerPresence) {
  if (peerPresence === next) return;
  peerPresence = next;
  notifyPresence();
}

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
    },
    now,
  );
  const decision = decidePresenceSend(lastSent, msg, now, { force });
  if (decision.kind === "skip") return;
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

function applySyncStatus(status: SyncStatus) {
  const nextActive = status.transport === "phoneix";
  const becameActive = !phoneixActive && nextActive;
  statusLoaded = true;
  phoneixActive = nextActive;
  if (!nextActive) {
    clearDeferred();
    lastSent = null;
    lastRemoteT = 0;
    setPeerPresence(null);
  } else if (becameActive) {
    closeNotified = false;
    lastSent = null;
    lastRemoteT = 0;
    if (enabled) void pushCurrentState(true);
  }
}

async function refreshSyncStatus(): Promise<void> {
  if (!inTauri) {
    statusLoaded = true;
    phoneixActive = false;
    return;
  }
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
  notifyEnabled();
  if (!value) {
    clearDeferred();
    lastSent = null;
    lastRemoteT = 0;
    setPeerPresence(null);
  } else if (phoneixActive) {
    lastSent = null;
    void pushCurrentState(true);
  }
}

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

async function replyPeer(id: string, body: { ok: boolean; error?: string }): Promise<void> {
  if (!inTauri) return;
  try {
    await invoke("peer_reply", { id, data: JSON.stringify(body) });
  } catch {
    /* zaman aşımında Rust tarafı busy döner */
  }
}

async function handlePeerRequest(id: string, rawData: string): Promise<void> {
  if (!enabled) {
    await replyPeer(id, { ok: false, error: "disabled" });
    return;
  }
  if (statusLoaded && !phoneixActive) {
    await replyPeer(id, { ok: false, error: "notpaired" });
    return;
  }
  const req = parsePeerRequest(rawData);
  if (!req) {
    await replyPeer(id, { ok: false, error: "invalid" });
    return;
  }
  try {
    if (req.type === "cmd") {
      switch (req.action) {
        case "toggle": {
          const st = await ViolaPlayer.getState();
          if (st.playing) await ViolaPlayer.pause();
          else await ViolaPlayer.play();
          break;
        }
        case "play":
          await ViolaPlayer.play();
          break;
        case "pause":
          await ViolaPlayer.pause();
          break;
        case "next":
          await ViolaPlayer.next();
          break;
        case "previous":
          await ViolaPlayer.previous();
          break;
        case "seek":
          await ViolaPlayer.seek({ positionMs: req.value });
          break;
        case "volume":
          setDesktopVolume(req.value);
          break;
      }
      await replyPeer(id, { ok: true });
      void pushCurrentState(true);
      return;
    }

    const tracks = await ensureLibrary();
    const found = findTrackByKey(tracks, req.trackKey);
    if (!found) {
      await replyPeer(id, { ok: false, error: "notfound" });
      return;
    }
    await ViolaPlayer.setQueue({
      tracks,
      index: found.index,
      play: req.play,
      positionMs: req.positionMs,
    });
    await replyPeer(id, { ok: true });
    void pushCurrentState(true);
  } catch {
    await replyPeer(id, { ok: false, error: "failed" });
  }
}

function sendIdleOnClose() {
  if (closeNotified || !inTauri || !enabled || !phoneixActive) return;
  closeNotified = true;
  clearDeferred();
  const msg = buildPresenceMessage({ hasTrack: false, playing: false }, Date.now());
  sendRawPresence(msg, msg.t);
}

export function initPresence(): void {
  if (initialized) return;
  initialized = true;

  subscribeLibrary((tracks) => {
    if (!peerPresence || peerPresence.idle || !peerPresence.trackKey) return;
    const known = hasTrackKey(tracks, peerPresence.trackKey);
    if (known !== peerPresence.playedLocalKnown) {
      setPeerPresence({ ...peerPresence, playedLocalKnown: known });
    }
  });

  if (!inTauri) return;

  void ViolaPlayer.addListener("state", (state) => {
    handlePlayerState(state, false);
  });

  subscribeSyncStatus(applySyncStatus);
  void refreshSyncStatus();

  void listen<string>("peer-presence", ({ payload }) => {
    if (!enabled) return;
    if (statusLoaded && !phoneixActive) return;
    const parsed = parsePresenceMessage(payload, Date.now(), "phone", (key) =>
      hasTrackKey(getLibrarySnapshot(), key),
    );
    if (!parsed) return;
    if (parsed.remoteT > 0 && lastRemoteT > 0 && parsed.remoteT < lastRemoteT) return;
    if (parsed.remoteT > 0) lastRemoteT = parsed.remoteT;
    setPeerPresence(parsed.presence);
  });

  void listen<{ id: string; data: string }>("peer-request", ({ payload }) => {
    void handlePeerRequest(payload.id, payload.data);
  });

  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", sendIdleOnClose);
    window.addEventListener("pagehide", sendIdleOnClose);
  }
}

export function usePeerPresence(): PeerPresence {
  const current = useSyncExternalStore(
    subscribePresence,
    () => peerPresence,
    () => null,
  );
  const isOn = useSyncExternalStore(
    subscribeEnabled,
    () => enabled,
    () => true,
  );
  return isOn ? current : null;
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

export async function peerCommand(action: PeerCommandAction, value?: number): Promise<boolean> {
  if (!inTauri || !enabled) return false;
  if (!statusLoaded) await refreshSyncStatus();
  if (!phoneixActive) return false;
  const payload = value !== undefined ? { type: "cmd", action, value } : { type: "cmd", action };
  try {
    const raw = await invoke<string>("phoneix_request", {
      data: JSON.stringify(payload),
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
    return parseBridgeReply(raw).ok;
  } catch {
    return false;
  }
}

export async function handoffFromPeer(): Promise<{ ok: boolean; error?: string }> {
  if (!inTauri) return { ok: false, error: "notpaired" };
  if (!enabled) return { ok: false, error: "disabled" };
  if (!statusLoaded) await refreshSyncStatus();
  if (!phoneixActive) return { ok: false, error: "notpaired" };
  const peer = peerPresence;
  if (!peer || peer.idle || !peer.trackKey) {
    return { ok: false, error: "notfound" };
  }
  const tracks = await ensureLibrary();
  const found = findTrackByKey(tracks, peer.trackKey);
  if (!found) {
    return { ok: false, error: "notfound" };
  }
  const positionMs = extrapolatePositionMs(peer, Date.now());
  await ViolaPlayer.setQueue({
    tracks,
    index: found.index,
    play: true,
    positionMs,
  });
  void pushCurrentState(true);
  await peerCommand("pause").catch(() => false);
  return { ok: true };
}
