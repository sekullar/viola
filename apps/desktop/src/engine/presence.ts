/** Masaüstünün saf presence mantığı: durum gönderme kararı ve gelen isteklerin çözümlenmesi (node --test ile sınanır). */

export type SimpleAction = "toggle" | "play" | "pause" | "next" | "previous";

export type WireQueueItem = { title: string; artist: string; key: string };
/** Protokol v2'de eklenen alanlar; eski telefon yok sayar. */
type WireExtras = { v?: number; claim?: number; volume?: number };

export type PresenceWireMessage =
  | (WireExtras & {
      type: "presence";
      idle: true;
      t: number;
    })
  | (WireExtras & {
      type: "presence";
      idle: false;
      playing: boolean;
      title: string;
      artist: string;
      trackKey: string;
      positionMs: number;
      durationMs: number;
      queue?: WireQueueItem[];
      t: number;
    });

export type ParsedPeerRequest =
  | { type: "cmd"; action: SimpleAction }
  | { type: "cmd"; action: "seek" | "volume"; value: number }
  | { type: "cmd"; action: "playTrack"; key: string; queue: string[] }
  | { type: "cmd"; action: "queueAdd" | "queueNext"; key: string }
  | { type: "cmd"; action: "skipTo"; key: string; offset: number }
  | { type: "cmd"; action: "library"; page: number; since: string }
  | { type: "cmd"; action: "stream"; keys: string[] }
  | { type: "handoff"; trackKey: string; positionMs: number; play: boolean; queue: string[] };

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

export function buildPresenceMessage(
  input: {
    hasTrack: boolean;
    playing: boolean;
    title?: string;
    artist?: string;
    positionMs?: number;
    durationMs?: number;
    queue?: WireQueueItem[];
  } & WireExtras,
  nowMs: number,
): PresenceWireMessage {
  const t = Number.isFinite(nowMs) ? Math.round(nowMs) : 0;
  const extras: WireExtras = {};
  if (input.v !== undefined) extras.v = input.v;
  if (input.claim !== undefined) extras.claim = input.claim;
  if (input.volume !== undefined) extras.volume = Math.round(input.volume * 100) / 100;
  if (!input.hasTrack) {
    return { type: "presence", idle: true, ...extras, t };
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
    ...(input.queue ? { queue: input.queue } : {}),
    ...extras,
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

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
/** Tek istekte kabul edilen kuyruk uzunluğu (gönderen en çok 200 yollar). */
const MAX_QUEUE_KEYS = 1000;
/** Telefonun tek istekte yenileyebileceği akış jetonu. */
const MAX_STREAM_KEYS = 5;
const keyList = (v: unknown): string[] =>
  Array.isArray(v) ? v.slice(0, MAX_QUEUE_KEYS).filter((k): k is string => typeof k === "string").map((k) => k.toLowerCase()) : [];

/**
 * Telefondan gelen isteği çözer. Hata: "unsupported" (bu sürüm tanımıyor; karşı taraf "güncel değil" der) ya da
 * "badvalue" (eylem tanındı, alanları bozuk).
 */
export function parsePeerRequest(raw: unknown): ParsedPeerRequest | { error: "unsupported" | "badvalue" } {
  const obj = asObject(raw);
  if (!obj) return { error: "badvalue" };
  if (obj.type === "handoff") {
    const trackKey = text(obj.trackKey).toLowerCase();
    if (!trackKey) return { error: "badvalue" };
    return { type: "handoff", trackKey, positionMs: count(obj.positionMs), play: obj.play !== false, queue: keyList(obj.queue) };
  }
  if (obj.type !== "cmd") return { error: "unsupported" };

  const action = text(obj.action);
  if (SIMPLE_ACTIONS.has(action)) return { type: "cmd", action: action as SimpleAction };
  const key = text(obj.key).toLowerCase();
  switch (action) {
    case "seek":
    case "volume":
      if (typeof obj.value !== "number" || !Number.isFinite(obj.value)) return { error: "badvalue" };
      return { type: "cmd", action, value: action === "seek" ? count(obj.value) : Math.max(0, Math.min(1, obj.value)) };
    case "playTrack":
      return key ? { type: "cmd", action, key, queue: keyList(obj.queue) } : { error: "badvalue" };
    case "queueAdd":
    case "queueNext":
      return key ? { type: "cmd", action, key } : { error: "badvalue" };
    case "skipTo":
      return key ? { type: "cmd", action, key, offset: count(obj.offset) } : { error: "badvalue" };
    case "library":
      return { type: "cmd", action, page: count(obj.page), since: text(obj.since) };
    case "stream": {
      const keys = keyList(obj.keys).slice(0, MAX_STREAM_KEYS);
      return keys.length ? { type: "cmd", action, keys } : { error: "badvalue" };
    }
    default:
      return { error: "unsupported" };
  }
}

const queueText = (m: PresenceWireMessage): string => (m.idle ? "" : (m.queue ?? []).map((q) => q.key).join("\u0002"));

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

  if (prev.message.idle !== next.idle || prev.message.volume !== next.volume || queueText(prev.message) !== queueText(next)) {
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
