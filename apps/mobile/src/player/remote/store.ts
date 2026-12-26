import { useCallback, useSyncExternalStore } from "react";
import {
  INITIAL_OUTPUT,
  attachStreams,
  clamp01,
  isOutdated,
  isStale,
  isUnreachable,
  keyOf,
  nextOutput,
  parseLibraryPage,
  parseRows,
  peerErrorText,
  peerPosition,
  rowsToTracks,
  streamOrder,
  type LibraryRow,
  type OutputId,
  type OutputState,
  type PeerDevice,
  type PeerReply,
  type PeerSnapshot,
  type PeerTrack,
  type StreamInfo,
} from "./logic";

/**
 * Tek oynatıcının ortak deposu: karşı cihazın durumu, etkin çıkış, karşı cihazın kütüphanesi ve komutlar.
 * Taşıyıcı (Capacitor eklentisi ya da Tauri) `connectPeer` ile takılır; kullanan bileşenler platformu bilmez.
 */
export type PeerBackend = {
  peer: PeerDevice;
  /** `cmd` / `handoff` isteği yollar. Hata fırlatmaz; ulaşılamazsa { ok:false, error }. `bulk`: büyük ve acelesiz yanıt. */
  request: (payload: Record<string, unknown>, opts?: { timeoutMs?: number; bulk?: boolean }) => Promise<PeerReply>;
  /** Karşı cihaza ulaşılamadı: bağlantı durumunu yeniden sor. */
  recheck: () => void;
  /** Karşıda olmayan şarkıları bu cihazdan akıtma (yalnız bilgisayar → telefon). */
  stream?: {
    can: (key: string) => boolean;
    /** Sırayla akış bilgileri; ilk birkaçı adreslidir. */
    open: (keys: string[]) => Promise<{ ok: true; infos: StreamInfo[] } | { ok: false; error: string }>;
  };
};

export type PeerLibrary = {
  status: "none" | "loading" | "ready" | "outdated";
  tracks: PeerTrack[];
  keys: ReadonlySet<string>;
};

export type RemoteState = {
  /** Karşı cihazın türü; taşıyıcı takılmadıysa null. */
  kind: PeerDevice | null;
  online: boolean;
  peer: PeerSnapshot | null;
  output: OutputId;
  /** Çalma devri sürüyor. */
  transferring: boolean;
  library: PeerLibrary;
};

const LIB_KEY = "viola.peer.library.v1";
const LIB_FRESH_MS = 60_000;
const COMMAND_TIMEOUT_MS = 8000;
const VOLUME_HOLD_MS = 1500;

let backend: PeerBackend | null = null;
let out: OutputState = INITIAL_OUTPUT;
let localPlaying = false;
let libRev = "";
let state: RemoteState = {
  kind: null,
  online: false,
  peer: null,
  output: "local",
  transferring: false,
  library: { status: "none", tracks: [], keys: new Set() },
};

const subs = new Set<() => void>();
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
function patch(next: Partial<RemoteState>) {
  const keys = Object.keys(next) as (keyof RemoteState)[];
  if (keys.every((k) => next[k] === state[k])) return;
  state = { ...state, ...next };
  subs.forEach((f) => f());
}

export const getRemoteState = (): RemoteState => state;
export const useRemote = (): RemoteState => useSyncExternalStore(subscribe, getRemoteState);

// ---------------------------------------------------------------- kısa bildirimler (toast)

const noticeSubs = new Set<(message: string) => void>();
export function onRemoteNotice(cb: (message: string) => void): () => void {
  noticeSubs.add(cb);
  return () => void noticeSubs.delete(cb);
}
export const notice = (message: string) => noticeSubs.forEach((f) => f(message));

/** Karşı cihaz bu cihazın kuyruğunu değiştirdi: açık kuyruk ekranı ve kayıtlı oturum yenilensin. */
const queueSubs = new Set<() => void>();
export function onLocalQueueChanged(cb: () => void): () => void {
  queueSubs.add(cb);
  return () => void queueSubs.delete(cb);
}
export const localQueueChanged = () => queueSubs.forEach((f) => f());

// ---------------------------------------------------------------- etkin çıkış

let holdTimer: ReturnType<typeof setTimeout> | undefined;

function setOutput(next: OutputState, extra: Partial<RemoteState> = {}) {
  const becamePeer = next.output === "peer" && state.output !== "peer";
  out = next;
  patch({ ...extra, output: next.output });
  if (becamePeer) void ensurePeerLibrary();
}

function evaluate(extra: Partial<RemoteState> = {}) {
  const s = { ...state, ...extra };
  setOutput(
    nextOutput(out, {
      peerOnline: s.online,
      peerHasTrack: !!s.peer && !s.peer.idle,
      peerPlaying: !!s.peer?.playing,
      localPlaying,
      now: Date.now(),
    }),
    extra,
  );
}

/** Kullanıcı çıkışı elle seçti: yalnız kumanda ve görünüm değişir, çalma devredilmez. */
export function selectOutput(output: OutputId) {
  if (output === "peer" && !state.online) {
    if (state.kind) notice(peerErrorText("offline", state.kind));
    return;
  }
  clearTimeout(holdTimer);
  setOutput({ ...out, output, manual: true, holdUntil: 0 });
}

/** Çalma devri: çıkışı hemen değiştirir; iki cihazın durumu oturana dek otomatik kurallar bekler. Geri alma işlevi döner. */
export function holdOutput(output: OutputId, ms = 8000): () => void {
  const before = out;
  clearTimeout(holdTimer);
  const mine: OutputState = { ...out, output, manual: false, holdUntil: Date.now() + ms };
  setOutput(mine);
  holdTimer = setTimeout(() => evaluate(), ms + 50);
  return () => {
    if (out.holdUntil !== mine.holdUntil) return; // arada başka bir seçim yapıldı
    clearTimeout(holdTimer);
    setOutput({ ...out, output: before.output, manual: before.manual, holdUntil: 0 });
    evaluate();
  };
}

/** Devir tamamlandı: yoldaki son durum mesajları için kısa bir süre daha beklenir, sonra otomatik kurallar yeniden işler. */
export function settleOutput(ms = 1500) {
  if (out.holdUntil <= Date.now() + ms) return;
  clearTimeout(holdTimer);
  out = { ...out, holdUntil: Date.now() + ms };
  holdTimer = setTimeout(() => evaluate(), ms + 50);
}

export const setTransferring = (on: boolean) => patch({ transferring: on });

// ---------------------------------------------------------------- taşıyıcıdan gelen durum

export function connectPeer(b: PeerBackend) {
  backend = b;
  loadLibraryCache();
  patch({ kind: b.peer });
  // Çalarken durum gelmez olduysa (uygulama çöktü, ağ koptu) eski şarkı çalıyor gibi kalmasın.
  let visibleAt = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) visibleAt = Date.now();
  });
  setInterval(() => {
    if (document.hidden || Date.now() - visibleAt < 3000 || !state.peer) return;
    if (isStale(state.peer, Date.now())) evaluate({ peer: null });
  }, 5000);
}

export function setPeerOnline(online: boolean) {
  if (online === state.online) return;
  evaluate(online ? { online } : { online, peer: null });
}

let volumeHoldUntil = 0;
export function setPeerSnapshot(next: PeerSnapshot | null) {
  const fresh = next && !isStale(next, Date.now()) ? next : null;
  // Ses çubuğu sürüklenirken yoldaki eski değer çubuğu geri sıçratmasın.
  const keepVolume = fresh && state.peer && Date.now() < volumeHoldUntil;
  evaluate({ peer: keepVolume ? { ...fresh, volume: state.peer!.volume } : fresh });
}

/** Bu cihazda çalma başladı/durdu (PlayerProvider bildirir). */
export function setLocalPlaying(playing: boolean) {
  if (playing === localPlaying) return;
  localPlaying = playing;
  evaluate();
}

/** Yanıt gelmeden arayüzü ilerletir; gerçek durum mesajı üzerine yazar. Geri alma işlevi döner. */
export function patchPeer(change: Partial<PeerSnapshot>): () => void {
  const before = state.peer;
  const now = Date.now();
  const base: PeerSnapshot = before ?? {
    idle: true, playing: false, title: "", artist: "", trackKey: "", positionMs: 0, durationMs: 0,
    receivedAt: now, queue: [], volume: null, claim: 0, version: 1,
  };
  const optimistic: PeerSnapshot = { ...base, positionMs: peerPosition(base, now), receivedAt: now, ...change };
  evaluate({ peer: optimistic });
  return () => {
    if (state.peer === optimistic) evaluate({ peer: before });
  };
}

// ---------------------------------------------------------------- komutlar

export async function peerRequest(
  payload: Record<string, unknown>,
  opts: { timeoutMs?: number; bulk?: boolean; silent?: boolean } = {},
): Promise<PeerReply> {
  if (!backend) return { ok: false, error: "notpaired" };
  const r = await backend.request(payload, { timeoutMs: opts.timeoutMs ?? COMMAND_TIMEOUT_MS, bulk: opts.bulk });
  if (!r.ok) {
    // Akış bilgisi verildiği hâlde "yok" diyen telefon, akışı bilmeyen eski sürümdür.
    if (r.error === "notfound" && r.reason !== "queue" && payload.stream) r.error = "unsupported";
    if (isUnreachable(r.error)) backend.recheck();
    if (!opts.silent) notice(peerErrorText(r.error, backend.peer, r.reason));
  }
  return r;
}

const canStreamKey = (key: string): boolean => !!backend?.stream?.can(key);
/** Şarkı karşı cihazda yoksa bu cihazdan akıtılabilir mi? */
export const canStreamToPeer = (track: { title: string; artist: string }): boolean => canStreamKey(keyOf(track));

/** Karşı cihazda çalınabilir mi (orada kayıtlı ya da buradan akıtılabilir); liste bilinmiyorsa null. */
export function peerPlayable(): ((key: string) => boolean) | null {
  const { status, keys } = state.library;
  return status === "ready" ? (k) => keys.has(k) || canStreamKey(k) : null;
}

/** Şarkı çalan ya da sıraya ekleyen istek (playTrack, handoff, queueAdd, queueNext): orada olmayanlara akış bilgisi eklenir. */
export async function peerTrackRequest(payload: Record<string, unknown>): Promise<PeerReply> {
  if (!backend?.stream) return peerRequest(payload);
  if (state.library.status !== "ready") await ensurePeerLibrary();
  const { status, keys: onPhone } = state.library;
  const target = String(payload.key ?? payload.trackKey ?? "");
  const queue = Array.isArray(payload.queue) ? (payload.queue as string[]) : [];
  const missing = status === "ready" ? streamOrder(queue, target, (k) => onPhone.has(k), canStreamKey) : [];
  if (!missing.length) return peerRequest(payload);
  const opened = await backend.stream.open(missing);
  if (opened.ok) return peerRequest(attachStreams(payload, target, opened.infos));
  if (missing[0] !== target) return peerRequest(payload); // istenen şarkı telefonda var; kuyruktaki eksikler atlanır
  notice(peerErrorText(opened.error, backend.peer));
  return { ok: false, error: opened.error };
}

const command = (action: string, extra: Record<string, unknown> = {}) => peerRequest({ type: "cmd", action, ...extra });

async function optimistic(change: Partial<PeerSnapshot>, action: string, extra?: Record<string, unknown>) {
  const undo = patchPeer(change);
  const r = await command(action, extra);
  if (!r.ok) undo();
}

export function peerToggle() {
  const p = state.peer;
  if (!p || p.idle) return void command("play");
  void optimistic({ playing: !p.playing }, p.playing ? "pause" : "play");
}

export function peerNext() {
  const [head, ...rest] = state.peer?.queue ?? [];
  if (!head) return void command("next");
  void optimistic({ title: head.title, artist: head.artist, trackKey: head.key, positionMs: 0, durationMs: 0, queue: rest }, "next");
}

export const peerPrevious = () => void command("previous");
export const peerSeek = (ms: number) => void optimistic({ positionMs: Math.max(0, Math.round(ms)) }, "seek", { value: Math.max(0, Math.round(ms)) });

/** Kuyrukta `offset` (1 = sıradaki) ilerideki şarkıya atlar; anahtar, kuyruk arada değiştiyse yanlış şarkıyı önler. */
export function peerSkipTo(offset: number) {
  const queue = state.peer?.queue ?? [];
  const item = queue[offset - 1];
  if (!item) return;
  void optimistic(
    { title: item.title, artist: item.artist, trackKey: item.key, positionMs: 0, durationMs: 0, playing: true, queue: queue.slice(offset) },
    "skipTo",
    { key: item.key, offset },
  );
}

// Ses: aynı anda tek istek yolda olur, bu sırada gelenlerden yalnız sonuncusu yollanır.
let volumeBusy = false;
let volumeNext: number | null = null;
export function setPeerVolume(value: number) {
  const v = clamp01(value);
  volumeHoldUntil = Date.now() + VOLUME_HOLD_MS;
  patchPeer({ volume: v });
  volumeNext = v;
  if (volumeBusy) return;
  volumeBusy = true;
  void (async () => {
    while (volumeNext !== null) {
      const send = volumeNext;
      volumeNext = null;
      const r = await command("volume", { value: send });
      if (!r.ok) volumeNext = null;
    }
    volumeBusy = false;
  })();
}

/** Şarkıyı karşı cihazın kuyruğuna ekler (next: sıradaki yap). */
export async function addToPeerQueue(track: { title: string; artist: string }, next: boolean): Promise<boolean> {
  const r = await peerTrackRequest({ type: "cmd", action: next ? "queueNext" : "queueAdd", key: keyOf(track) });
  if (r.ok) notice(state.kind === "pc" ? (next ? "Bilgisayarda sıradaki yapıldı" : "Bilgisayarda sıraya eklendi") : next ? "Telefonda sıradaki yapıldı" : "Telefonda sıraya eklendi");
  else if (r.error === "notfound") void ensurePeerLibrary(true);
  return r.ok;
}

// ---------------------------------------------------------------- karşı cihazın kütüphanesi

const libraryFrom = (rows: LibraryRow[]): PeerLibrary => {
  const tracks = rowsToTracks(rows);
  return { status: "ready", tracks, keys: new Set(tracks.map((t) => t.key)) };
};

function loadLibraryCache() {
  try {
    const v = JSON.parse(localStorage.getItem(LIB_KEY) ?? "null") as { rev?: unknown; rows?: unknown } | null;
    if (typeof v?.rev !== "string") return;
    libRev = v.rev;
    patch({ library: libraryFrom(parseRows(v.rows)) });
  } catch {
    /* önbellek yok sayılır */
  }
}

let libCheckedAt = 0;
let libInflight: Promise<void> | null = null;
/** Karşı cihazın şarkı listesini gerektiğinde alır; değişmediyse tek küçük istekle doğrulanır (en çok dakikada bir). */
export function ensurePeerLibrary(force = false): Promise<void> {
  if (libInflight) return libInflight;
  if (!backend || !state.online || (!force && Date.now() - libCheckedAt < LIB_FRESH_MS)) return Promise.resolve();
  libCheckedAt = Date.now();
  if (state.library.status !== "ready") patch({ library: { ...state.library, status: "loading" } });
  libInflight = fetchLibrary().finally(() => {
    libInflight = null;
    if (state.library.status === "loading") patch({ library: { ...state.library, status: "none" } });
  });
  return libInflight;
}

async function fetchLibrary(): Promise<void> {
  // Sayfalar arasında kütüphane değişirse (rev farklı) bir kez baştan alınır.
  for (let attempt = 0; attempt < 2; attempt++) {
    const rows: LibraryRow[] = [];
    let rev = "";
    let restart = false;
    for (let page = 0, pages = 1; page < pages; page++) {
      const r = await peerRequest(
        { type: "cmd", action: "library", page, ...(page === 0 && libRev ? { since: libRev } : {}) },
        { silent: true, bulk: true, timeoutMs: 20_000 },
      );
      if (!r.ok && isOutdated(r.error)) {
        libRev = "";
        patch({ library: { status: "outdated", tracks: [], keys: new Set() } });
        return;
      }
      const p = parseLibraryPage(r);
      if (!p) {
        libCheckedAt = 0; // ulaşılamadı: bir sonraki ihtiyaçta yeniden dene
        return;
      }
      if (p.same) return;
      if (page > 0 && p.rev !== rev) {
        restart = true;
        break;
      }
      rev = p.rev;
      pages = p.pages;
      rows.push(...p.rows);
    }
    if (restart) continue;
    libRev = rev;
    patch({ library: libraryFrom(rows) });
    try {
      localStorage.setItem(LIB_KEY, JSON.stringify({ rev, rows }));
    } catch {
      /* dolu: bir dahaki açılışta yeniden alınır */
    }
    return;
  }
}

/** Karşı cihaz etkin çıkışken "bu şarkı orada var mı" sorusu; çıkış bu cihazsa ya da liste bilinmiyorsa null. */
export function usePeerHas(): ((track: { title: string; artist: string }) => boolean) | null {
  const keys = useSyncExternalStore(subscribe, () => (state.output === "peer" && state.library.status === "ready" ? state.library.keys : null));
  const has = useCallback((t: { title: string; artist: string }) => !keys || keys.has(keyOf(t)), [keys]);
  return keys ? has : null;
}
