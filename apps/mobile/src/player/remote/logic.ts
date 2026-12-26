/**
 * Cihazlar arası tek oynatıcının saf mantığı (PRESENCE_SPEC.md v2). Telefon ve masaüstü aynı dosyayı kullanır.
 * DOM, React ve eklenti içermez; `node --test` ile doğrudan sınanır (tests/remote-logic.test.mjs).
 */

export const PROTOCOL_VERSION = 2;
/** Durum mesajına konan "sıradaki" şarkı sayısı. */
export const PRESENCE_QUEUE_MAX = 20;
/** Çalarken 10 sn'de bir durum gelir; bu süre hiç gelmezse karşı cihazın durumu bayat sayılır. */
export const STALE_PLAYING_MS = 45_000;

export type PeerDevice = "phone" | "pc";
export type OutputId = "local" | "peer";

export type PeerQueueItem = { title: string; artist: string; key: string };

/** Karşı cihazın son bildirdiği oynatma durumu. */
export type PeerSnapshot = {
  idle: boolean;
  playing: boolean;
  title: string;
  artist: string;
  trackKey: string;
  positionMs: number;
  durationMs: number;
  receivedAt: number;
  /** Sıradaki birkaç şarkı (v2); eski sürüm yollamaz: boş. */
  queue: PeerQueueItem[];
  /** 0..1; eski sürüm yollamaz: null. */
  volume: number | null;
  /** Çalma kimliği (v2); eski sürümde 0. */
  claim: number;
  /** Karşı tarafın protokol sürümü; alan yoksa 1. */
  version: number;
};

export type PeerReply = { ok: boolean; error?: string; [field: string]: unknown };

/** Eşitleme verisindekiyle aynı anahtar (userData.trackKey, PresenceSender.trackKey). */
export function keyOf(track: { title: string; artist: string }): string {
  return `${track.artist}\u0001${track.title}`.toLowerCase();
}

export function asObject(raw: unknown): Record<string, unknown> | null {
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

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const posInt = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
export const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

function parseQueue(raw: unknown): PeerQueueItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PeerQueueItem[] = [];
  for (const entry of raw.slice(0, PRESENCE_QUEUE_MAX)) {
    const o = asObject(entry);
    if (!o) continue;
    const title = str(o.title);
    const artist = str(o.artist);
    if (title || artist) out.push({ title, artist, key: str(o.key).toLowerCase() || keyOf({ title, artist }) });
  }
  return out;
}

/** Ham durum mesajını çözer; eksik v2 alanları varsayılana düşer. Durum mesajı değilse null. */
export function parsePeerSnapshot(raw: unknown, receivedAt: number): PeerSnapshot | null {
  const o = asObject(raw);
  if (!o || (o.type !== undefined && o.type !== "presence")) return null;
  const idle = o.idle === true;
  const title = idle ? "" : str(o.title);
  const artist = idle ? "" : str(o.artist);
  return {
    idle,
    playing: !idle && o.playing === true,
    title,
    artist,
    trackKey: idle ? "" : str(o.trackKey).toLowerCase() || (title || artist ? keyOf({ title, artist }) : ""),
    positionMs: idle ? 0 : posInt(o.positionMs),
    durationMs: idle ? 0 : posInt(o.durationMs),
    receivedAt,
    queue: idle ? [] : parseQueue(o.queue),
    volume: typeof o.volume === "number" && Number.isFinite(o.volume) ? clamp01(o.volume) : null,
    claim: posInt(o.claim),
    version: posInt(o.v) || 1,
  };
}

export function parseReply(raw: unknown): PeerReply {
  const o = asObject(raw);
  if (!o) return { ok: false, error: "badreply" };
  return { ...o, ok: o.ok === true, error: typeof o.error === "string" ? o.error : undefined };
}

/** Karşı cihazdaki anlık konum: bildirilen konum + (çalıyorsa) geçen süre. */
export function peerPosition(
  p: Pick<PeerSnapshot, "idle" | "playing" | "positionMs" | "durationMs" | "receivedAt">,
  nowMs: number,
): number {
  if (p.idle) return 0;
  const pos = p.positionMs + (p.playing && p.receivedAt > 0 ? Math.max(0, nowMs - p.receivedAt) : 0);
  return p.durationMs > 0 ? Math.min(pos, p.durationMs) : pos;
}

export function isStale(p: Pick<PeerSnapshot, "playing" | "receivedAt">, nowMs: number): boolean {
  return p.playing && nowMs - p.receivedAt > STALE_PLAYING_MS;
}

// ---------------------------------------------------------------- hata metinleri

/** Bu hatalarda karşı cihaza ulaşılamamıştır. */
export const isUnreachable = (code: string | undefined): boolean =>
  code === "offline" || code === "pcoffline" || code === "unavailable" || code === "timeout" || code === "busy";

/** Eski sürümler bilinmeyen eylemde "badaction" (telefon) ya da "invalid" (masaüstü) döndürür. */
export const isOutdated = (code: string | undefined): boolean =>
  code === "unsupported" || code === "badaction" || code === "invalid";

export function peerErrorText(code: string | undefined, peer: PeerDevice, reason?: unknown): string {
  const at = peer === "pc" ? "Bilgisayarda" : "Telefonda";
  if (isOutdated(code)) return peer === "pc" ? "Karşı cihaz güncel değil: bilgisayardaki Viola'yı güncelle" : "Karşı cihaz güncel değil: telefondaki Viola'yı güncelle";
  if (code === "notfound" && reason === "queue") return "Sıra bu arada değişti, yeniden dene";
  if (code === "notfound") return `Bu şarkı ${at.toLowerCase()} yok`;
  if (code === "streamlan") return "Akış için telefon ve bilgisayar aynı Wi-Fi ağında olmalı";
  if (code === "streamdisabled") return 'Telefonda Ayarlar > "Bilgisayardan akış" kapalı';
  if (code === "streamfile") return "Bu şarkı telefona akıtılamıyor";
  if (code === "disabled") return `${at} "Cihazlar arası oynatma" kapalı`;
  if (code === "nopermission") return `${at} müzik izni verilmemiş`;
  if (code === "notpaired" || code === "denied") return "Cihazlar Phoneix ile eşleşmemiş";
  if (code === "timeout" || code === "busy") return peer === "pc" ? "Bilgisayardaki Viola yanıt vermedi" : "Telefondaki Viola yanıt vermedi";
  if (isUnreachable(code)) return peer === "pc" ? "Bilgisayara ulaşılamıyor" : "Telefona ulaşılamıyor";
  return "Komut gönderilemedi";
}

// ---------------------------------------------------------------- çıkış seçimi

export type OutputState = {
  output: OutputId;
  /** Kullanıcı elle seçti: bağlantı sürdükçe otomatik kurallar bunu bozmaz (bkz. nextOutput). */
  manual: boolean;
  /** Çalma devri sürerken (epoch ms) otomatik kurallar bekler; iki cihazın durumu henüz oturmamıştır. */
  holdUntil: number;
  peerPlaying: boolean;
  localPlaying: boolean;
};

export type OutputInput = {
  peerOnline: boolean;
  /** Karşı cihazda yüklü bir şarkı var (çalıyor ya da duraklatılmış). */
  peerHasTrack: boolean;
  peerPlaying: boolean;
  localPlaying: boolean;
  now: number;
};

export const INITIAL_OUTPUT: OutputState = { output: "local", manual: false, holdUntil: 0, peerPlaying: false, localPlaying: false };

/**
 * Etkin çıkışı günceller:
 *  - bağlantı koptu → bu cihaz, elle seçim unutulur;
 *  - karşı cihaz çalıyor, burası susuyor → karşı cihaz (varsayılan);
 *  - karşı cihaz duraklatılınca çıkış değişmez (yeniden başlatılabilsin); boşalırsa ya da burada çalma başlarsa bu cihaz;
 *  - elle seçim korunur; yalnız seçilen cihaz susarken öbüründe çalma YENİ başlarsa ses nereden geliyorsa oraya geçilir.
 */
export function nextOutput(s: OutputState, i: OutputInput): OutputState {
  const base: OutputState = { ...s, peerPlaying: i.peerPlaying, localPlaying: i.localPlaying };
  const go = (output: OutputId): OutputState => ({ ...base, output, manual: false, holdUntil: 0 });
  if (!i.peerOnline) return go("local");
  if (i.now < s.holdUntil) return base;
  if (s.manual) {
    if (s.output === "local" && i.peerPlaying && !s.peerPlaying && !i.localPlaying) return go("peer");
    if (s.output === "peer" && i.localPlaying && !s.localPlaying && !i.peerPlaying) return go("local");
    return base;
  }
  if (s.output === "local") return i.peerPlaying && !i.localPlaying ? go("peer") : base;
  if (!i.peerHasTrack || (i.localPlaying && !i.peerPlaying)) return go("local");
  return base;
}

// ---------------------------------------------------------------- tek kaynak kimliği

/**
 * Aynı anda tek cihaz çalar. Her çalma başlangıcı artan bir kimlik alır (Lamport sayacı: görülen en büyük + 1; cihaz
 * saatlerinin farkından etkilenmez). Büyük kimlik kazanır; eşitlikte telefon kazanır, böylece iki taraf da aynı karara varır.
 */
export type ClaimState = { mine: number; seen: number };

/** Şarkı geçişindeki kısa duraklama yeni bir başlangıç sayılmaz. */
export const CLAIM_GAP_MS = 1000;

export function observeClaim(s: ClaimState, claim: number): ClaimState {
  return claim > s.seen ? { ...s, seen: claim } : s;
}

export function beginClaim(s: ClaimState, silentForMs: number): ClaimState {
  if (s.mine > 0 && s.mine >= s.seen && silentForMs < CLAIM_GAP_MS) return s;
  const mine = Math.max(s.mine, s.seen) + 1;
  return { mine, seen: mine };
}

/** Karşı cihaz `peerClaim` ile çalıyorsa bu cihaz susmalı mı? Kimliksiz (eski sürüm) cihaz asla susturmaz. */
export function mustYield(s: ClaimState, peerClaim: number, self: PeerDevice): boolean {
  if (peerClaim <= 0) return false;
  return peerClaim > s.mine || (peerClaim === s.mine && self === "pc");
}

// ---------------------------------------------------------------- şarkı seçerek çalma

export const QUEUE_BEFORE = 50;
export const QUEUE_AFTER = 150;

/**
 * Karşı cihazda çalınacak şarkı ve çevresindeki kuyruk. `has` biliniyorsa karşıda olmayanlar atılır; istenen şarkı orada
 * yoksa listedeki sonraki ilk uygun şarkıdan başlanır. Hiçbiri yoksa null.
 */
export function buildPeerQueue(
  keys: readonly string[],
  index: number,
  has: ((key: string) => boolean) | null,
): { key: string; queue: string[] } | null {
  if (index < 0 || index >= keys.length) return null;
  let start = index;
  if (has) while (start < keys.length && !has(keys[start])) start++;
  if (start >= keys.length) return null;
  const slice = keys.slice(Math.max(0, start - QUEUE_BEFORE), start + QUEUE_AFTER);
  const queue = has ? slice.filter(has) : slice;
  return { key: keys[start], queue };
}

/** İstenen anahtarları kütüphaneden sırasıyla bulur; bulunmayanlar atlanır. Hedef yoksa null. */
export function resolveQueue<T>(
  byKey: ReadonlyMap<string, T>,
  key: string,
  queue: readonly string[],
): { tracks: T[]; index: number } | null {
  const target = byKey.get(key);
  if (!target) return null;
  const tracks: T[] = [];
  let index = -1;
  for (const k of queue) {
    const t = byKey.get(k);
    if (!t) continue;
    if (index < 0 && k === key) index = tracks.length;
    tracks.push(t);
  }
  return index < 0 ? { tracks: [target], index: 0 } : { tracks, index };
}

/** Kuyrukta `offset` ileride beklenen şarkı duruyorsa o, kuyruk arada değiştiyse anahtarla aranan ilk sıra; yoksa -1. */
export function findUpcoming(upcomingKeys: readonly string[], key: string, offset: number): number {
  if (offset >= 1 && upcomingKeys[offset - 1] === key) return offset;
  const at = upcomingKeys.indexOf(key);
  return at < 0 ? -1 : at + 1;
}

// ---------------------------------------------------------------- kütüphane paylaşımı

/** Tel biçimi: [sanatçı, başlık, süre (sn)]. */
export type LibraryRow = [artist: string, title: string, seconds: number];
export type PeerTrack = { key: string; title: string; artist: string; durationMs: number };

export const LIBRARY_PAGE = 800;

/** İçerik değişince değişen kısa özet (FNV-1a). Yalnız üreten cihazın kendi değeriyle karşılaştırılır. */
export function libraryRev(rows: readonly LibraryRow[]): string {
  let h = 0x811c9dc5;
  for (const [artist, title, seconds] of rows) {
    const s = `${artist}\u0001${title}\u0001${seconds}\u0002`;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  }
  return `${rows.length}-${(h >>> 0).toString(36)}`;
}

export function libraryReply(rows: readonly LibraryRow[], rev: string, page: number, since: string): PeerReply {
  if (since && since === rev) return { ok: true, rev, same: true };
  const pages = Math.max(1, Math.ceil(rows.length / LIBRARY_PAGE));
  return { ok: true, rev, total: rows.length, page, pages, rows: rows.slice(page * LIBRARY_PAGE, (page + 1) * LIBRARY_PAGE) };
}

export type LibraryPage = { rev: string; same: boolean; pages: number; rows: LibraryRow[] };

export function parseLibraryPage(reply: PeerReply): LibraryPage | null {
  if (!reply.ok || typeof reply.rev !== "string" || !reply.rev) return null;
  if (reply.same === true) return { rev: reply.rev, same: true, pages: 0, rows: [] };
  if (!Array.isArray(reply.rows)) return null;
  const rows = parseRows(reply.rows);
  return { rev: reply.rev, same: false, pages: posInt(reply.pages) || 1, rows };
}

export function parseRows(raw: unknown): LibraryRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: LibraryRow[] = [];
  for (const r of raw) if (Array.isArray(r) && typeof r[0] === "string" && typeof r[1] === "string") rows.push([r[0], r[1], posInt(r[2])]);
  return rows;
}

export function rowsToTracks(rows: readonly LibraryRow[]): PeerTrack[] {
  const seen = new Set<string>();
  const out: PeerTrack[] = [];
  for (const [artist, title, seconds] of rows) {
    const key = keyOf({ artist, title });
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, title, artist, durationMs: seconds * 1000 });
  }
  return out;
}

/** Aramada büyük/küçük harf, ı/i ve aksan farkı yok sayılır. */
export const foldText = (s: string): string =>
  s
    .toLocaleLowerCase("tr")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

// ---------------------------------------------------------------- bilgisayardan telefona akış

/**
 * Telefonda olmayan bir şarkının akış bilgisi. `url` yoksa telefon, sırası yaklaşınca jetonu `stream` komutuyla ister.
 * `alts`: bilgisayarın öbür yerel ağ adresleri (`http://<adres>:<port>`); ilk adrese bağlanılamazsa denenir.
 */
export type StreamInfo = {
  key: string;
  title: string;
  artist: string;
  durationMs: number;
  url?: string;
  coverUrl?: string;
  alts?: string[];
};

/** Bir komutla jetonu verilen en çok şarkı: çalınacak olan ve önceden yüklenecek iki şarkı. */
export const STREAM_TICKETS = 3;

/** Telefonda olmayıp akıtılabilecek anahtarlar; istenen şarkı ve sonrası önce, öncekiler en sonda. Tekrarsız. */
export function streamOrder(
  keys: readonly string[],
  target: string,
  onPhone: (key: string) => boolean,
  canStream: (key: string) => boolean,
): string[] {
  const at = Math.max(0, keys.indexOf(target));
  return [...new Set([target, ...keys.slice(at), ...keys.slice(0, at)])].filter((k) => !onPhone(k) && canStream(k));
}

export function streamInfo(
  track: { title: string; artist: string; durationMs: number },
  bases: readonly string[],
  token: string | undefined,
): StreamInfo {
  const info: StreamInfo = { key: keyOf(track), title: track.title, artist: track.artist, durationMs: Math.round(track.durationMs) };
  if (!token || !bases.length) return info;
  const [base, ...alts] = bases;
  return { ...info, url: `${base}/viola/stream/${token}`, coverUrl: `${base}/viola/cover/${token}`, ...(alts.length ? { alts } : {}) };
}

/** Akış bilgilerini komuta ekler: istenen şarkınınki `stream`, kuyruktaki öbürlerininki `streams`. */
export function attachStreams(payload: Record<string, unknown>, target: string, infos: readonly StreamInfo[]): Record<string, unknown> {
  const stream = infos.find((i) => i.key === target);
  const streams = infos.filter((i) => i.key !== target);
  return { ...payload, ...(stream ? { stream } : {}), ...(streams.length ? { streams } : {}) };
}
