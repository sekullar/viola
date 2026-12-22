/** Saf presence mantığı (DOM / Tauri bağımsız; node --test ile doğrudan test edilebilir). */

export type PeerDevice = "phone" | "pc";

export type PeerCommandAction =
  | "toggle"
  | "play"
  | "pause"
  | "next"
  | "previous"
  | "seek"
  | "volume";

export type PeerPresenceState = {
  device: PeerDevice;
  idle: boolean;
  playing: boolean;
  title: string;
  artist: string;
  trackKey: string;
  positionMs: number;
  durationMs: number;
  receivedAt: number;
  playedLocalKnown: boolean;
};

export type PeerPresence = PeerPresenceState | null;

export type PresenceWireMessage =
  | {
      type: "presence";
      idle: true;
      t: number;
    }
  | {
      type: "presence";
      idle: false;
      playing: boolean;
      title: string;
      artist: string;
      trackKey: string;
      positionMs: number;
      durationMs: number;
      t: number;
    };

export type ParsedPeerPresence = {
  presence: PeerPresenceState;
  remoteT: number;
};

export type ParsedPeerRequest =
  | {
      type: "cmd";
      action: Exclude<PeerCommandAction, "seek" | "volume">;
    }
  | {
      type: "cmd";
      action: "seek";
      value: number;
    }
  | {
      type: "cmd";
      action: "volume";
      value: number;
    }
  | {
      type: "handoff";
      trackKey: string;
      positionMs: number;
      play: boolean;
    };

export type PresenceThrottleState = {
  message: PresenceWireMessage;
  sentAt: number;
};

export type PresenceSendDecision =
  | { kind: "send" }
  | { kind: "defer"; waitMs: number }
  | { kind: "skip" };

export const PRESENCE_MIN_INTERVAL_MS = 1000;
export const PRESENCE_HEARTBEAT_MS = 10_000;
export const PRESENCE_SEEK_THRESHOLD_MS = 2000;
export const PRESENCE_PAUSED_SEEK_THRESHOLD_MS = 500;

const SIMPLE_ACTIONS = new Set<string>(["toggle", "play", "pause", "next", "previous"]);

export function makeTrackKey(track: { title: string; artist: string }): string {
  return `${track.artist}\u0001${track.title}`.toLowerCase();
}

export function findTrackByKey<T extends { title: string; artist: string }>(
  tracks: readonly T[],
  key: string,
): { track: T; index: number } | null {
  if (!key) return null;
  const target = key.toLowerCase();
  for (let i = 0; i < tracks.length; i++) {
    if (makeTrackKey(tracks[i]) === target) {
      return { track: tracks[i], index: i };
    }
  }
  return null;
}

export function hasTrackKey(tracks: readonly { title: string; artist: string }[], key: string): boolean {
  return findTrackByKey(tracks, key) !== null;
}

export function extrapolatePositionMs(
  presence: Pick<PeerPresenceState, "idle" | "playing" | "positionMs" | "durationMs" | "receivedAt">,
  nowMs: number,
): number {
  if (presence.idle) return 0;
  const base = Number.isFinite(presence.positionMs) ? Math.max(0, presence.positionMs) : 0;
  const dur = Number.isFinite(presence.durationMs) ? Math.max(0, presence.durationMs) : 0;
  const elapsed = presence.playing && Number.isFinite(nowMs) ? Math.max(0, nowMs - presence.receivedAt) : 0;
  const pos = base + elapsed;
  return dur > 0 ? Math.min(pos, dur) : pos;
}

export function buildPresenceMessage(
  input: {
    hasTrack: boolean;
    playing: boolean;
    title?: string;
    artist?: string;
    positionMs?: number;
    durationMs?: number;
  },
  nowMs: number,
): PresenceWireMessage {
  const t = Number.isFinite(nowMs) ? Math.round(nowMs) : 0;
  if (!input.hasTrack) {
    return { type: "presence", idle: true, t };
  }
  const title = input.title ?? "";
  const artist = input.artist ?? "";
  const positionMs = Number.isFinite(input.positionMs) ? Math.max(0, Math.round(input.positionMs ?? 0)) : 0;
  const durationMs = Number.isFinite(input.durationMs) ? Math.max(0, Math.round(input.durationMs ?? 0)) : 0;
  return {
    type: "presence",
    idle: false,
    playing: Boolean(input.playing),
    title,
    artist,
    trackKey: makeTrackKey({ title, artist }),
    positionMs,
    durationMs,
    t,
  };
}

function asObject(raw: unknown): Record<string, unknown> | null {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function parsePresenceMessage(
  raw: unknown,
  receivedAt: number,
  device: PeerDevice,
  isKnownLocal: (trackKey: string) => boolean,
): ParsedPeerPresence | null {
  const obj = asObject(raw);
  if (!obj || obj.type !== "presence") return null;
  const remoteT = typeof obj.t === "number" && Number.isFinite(obj.t) ? obj.t : 0;
  if (obj.idle === true) {
    return {
      remoteT,
      presence: {
        device,
        idle: true,
        playing: false,
        title: "",
        artist: "",
        trackKey: "",
        positionMs: 0,
        durationMs: 0,
        receivedAt,
        playedLocalKnown: false,
      },
    };
  }
  const title = typeof obj.title === "string" ? obj.title : "";
  const artist = typeof obj.artist === "string" ? obj.artist : "";
  const rawKey = typeof obj.trackKey === "string" && obj.trackKey.length > 0
    ? obj.trackKey.toLowerCase()
    : title || artist
      ? makeTrackKey({ title, artist })
      : "";
  const positionMs = typeof obj.positionMs === "number" && Number.isFinite(obj.positionMs)
    ? Math.max(0, Math.round(obj.positionMs))
    : 0;
  const durationMs = typeof obj.durationMs === "number" && Number.isFinite(obj.durationMs)
    ? Math.max(0, Math.round(obj.durationMs))
    : 0;
  return {
    remoteT,
    presence: {
      device,
      idle: false,
      playing: Boolean(obj.playing),
      title,
      artist,
      trackKey: rawKey,
      positionMs,
      durationMs,
      receivedAt,
      playedLocalKnown: rawKey.length > 0 ? isKnownLocal(rawKey) : false,
    },
  };
}

export function parsePeerRequest(raw: unknown): ParsedPeerRequest | null {
  const obj = asObject(raw);
  if (!obj || typeof obj.type !== "string") return null;
  if (obj.type === "cmd") {
    const action = obj.action;
    if (typeof action !== "string") return null;
    if (SIMPLE_ACTIONS.has(action)) {
      return { type: "cmd", action: action as Exclude<PeerCommandAction, "seek" | "volume"> };
    }
    if (action === "seek") {
      if (typeof obj.value !== "number" || !Number.isFinite(obj.value)) return null;
      return { type: "cmd", action: "seek", value: Math.max(0, Math.round(obj.value)) };
    }
    if (action === "volume") {
      if (typeof obj.value !== "number" || !Number.isFinite(obj.value)) return null;
      return { type: "cmd", action: "volume", value: Math.max(0, Math.min(1, obj.value)) };
    }
    return null;
  }
  if (obj.type === "handoff") {
    if (typeof obj.trackKey !== "string" || obj.trackKey.length === 0) return null;
    const positionMs = typeof obj.positionMs === "number" && Number.isFinite(obj.positionMs)
      ? Math.max(0, Math.round(obj.positionMs))
      : 0;
    const play = typeof obj.play === "boolean" ? obj.play : true;
    return {
      type: "handoff",
      trackKey: obj.trackKey.toLowerCase(),
      positionMs,
      play,
    };
  }
  return null;
}

export function parseBridgeReply(raw: unknown): { ok: boolean; error?: string } {
  const obj = asObject(raw);
  if (!obj) return { ok: false, error: "invalid" };
  const ok = obj.ok === true;
  const error = typeof obj.error === "string" ? obj.error : undefined;
  return error !== undefined ? { ok, error } : { ok };
}

export function decidePresenceSend(
  prev: PresenceThrottleState | null,
  next: PresenceWireMessage,
  nowMs: number,
  opts?: { force?: boolean },
): PresenceSendDecision {
  if (opts?.force) {
    return { kind: "send" };
  }
  if (!prev) {
    return { kind: "send" };
  }

  const elapsed = Math.max(0, nowMs - prev.sentAt);
  let changed = false;

  if (prev.message.idle !== next.idle) {
    changed = true;
  } else if (!prev.message.idle && !next.idle) {
    if (
      prev.message.trackKey !== next.trackKey ||
      prev.message.playing !== next.playing ||
      prev.message.durationMs !== next.durationMs
    ) {
      changed = true;
    } else if (prev.message.playing) {
      const expectedPos = prev.message.positionMs + elapsed;
      if (Math.abs(next.positionMs - expectedPos) >= PRESENCE_SEEK_THRESHOLD_MS) {
        changed = true;
      }
    } else if (Math.abs(next.positionMs - prev.message.positionMs) >= PRESENCE_PAUSED_SEEK_THRESHOLD_MS) {
      changed = true;
    }
  }

  const heartbeatDue = !next.idle && next.playing && elapsed >= PRESENCE_HEARTBEAT_MS;
  if (!changed && !heartbeatDue) {
    return { kind: "skip" };
  }
  if (elapsed < PRESENCE_MIN_INTERVAL_MS) {
    return { kind: "defer", waitMs: PRESENCE_MIN_INTERVAL_MS - elapsed };
  }
  return { kind: "send" };
}
