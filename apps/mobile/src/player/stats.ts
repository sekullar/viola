import { useEffect, useMemo, useState } from "react";
import { usePlayer } from "./PlayerProvider";
import { ViolaPlayer, type LocalTrack } from "./native";
import { trackKey, useLikedKeys } from "./userData";
import { dayKey, getHistory, getRecognized, useHistoryVersion, type HistoryStore, type Meta } from "./history";
import type { ArtistStat, HomeData, Mix, TrackStat, WrappedData, WrappedPeriod } from "./statsTypes";

const DAY = 86_400_000;
const SESSION_KEY = "viola.session";

type Agg = {
  tracks: Map<string, { plays: number; ms: number }>;
  hours: number[]; // ms
  weekdays: number[]; // ms, Pazartesi=0
  dayMs: Map<string, number>;
};

/** [from, to] aralığındaki günleri toplar. */
function aggregate(store: HistoryStore, from: number, to: number): Agg {
  const a: Agg = { tracks: new Map(), hours: new Array(24).fill(0), weekdays: new Array(7).fill(0), dayMs: new Map() };
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);
  for (const [dk, day] of Object.entries(store.days)) {
    const [y, m, d] = dk.split("-").map(Number);
    const noon = new Date(y, m - 1, d, 12).getTime();
    if (noon < start.getTime() || noon > to) continue;
    let total = 0;
    for (const [k, [plays, ms]] of Object.entries(day.t)) {
      const cur = a.tracks.get(k) ?? { plays: 0, ms: 0 };
      cur.plays += plays;
      cur.ms += ms;
      a.tracks.set(k, cur);
      total += ms;
    }
    day.h.forEach((v, i) => (a.hours[i] += v));
    a.weekdays[(new Date(noon).getDay() + 6) % 7] += total;
    a.dayMs.set(dk, total);
  }
  return a;
}

function libraryByKey(library: LocalTrack[]) {
  const m = new Map<string, LocalTrack>();
  for (const t of library) if (!m.has(trackKey(t))) m.set(trackKey(t), t);
  return m;
}

function toStat(key: string, v: { plays: number; ms: number }, meta: Meta | undefined, byKey: Map<string, LocalTrack>): TrackStat | null {
  if (!meta) return null;
  const track = byKey.get(key);
  return { key, title: meta.ti, artist: meta.ar, plays: v.plays, ms: v.ms, lastPlayed: meta.l, uri: track?.uri, track };
}

/** Gün boyunca sabit, her gün değişen rastgele sıralama (Anasayfa "unutulanlar" her açılışta zıplamasın). */
function seededShuffle<T>(arr: T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rnd = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h >>> 0) % 100000) / 100000;
  };
  const r = [...arr];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

function topLocal(agg: Agg, store: HistoryStore, byKey: Map<string, LocalTrack>, limit: number): LocalTrack[] {
  return [...agg.tracks.entries()]
    .sort((a, b) => b[1].plays - a[1].plays || b[1].ms - a[1].ms)
    .map(([k]) => byKey.get(k))
    .filter((t): t is LocalTrack => !!t)
    .slice(0, limit);
}

export function computeHome(store: HistoryStore, library: LocalTrack[], likedCount: number, now = Date.now()): HomeData {
  const byKey = libraryByKey(library);
  const byId = new Map(library.map((t) => [t.id, t]));
  const all = aggregate(store, 0, now);
  let totalPlays = 0;
  for (const v of all.tracks.values()) totalPlays += v.plays;

  const recent: TrackStat[] = Object.entries(store.meta)
    .sort((a, b) => b[1].l - a[1].l)
    .slice(0, 12)
    .map(([k, meta]) => toStat(k, all.tracks.get(k) ?? { plays: 0, ms: 0 }, meta, byKey))
    .filter((t): t is TrackStat => !!t);

  const byAdded = [...library].sort((a, b) => (b.added ?? 0) - (a.added ?? 0));
  const recentlyAdded = byAdded.slice(0, 20);
  const addedSince = now / 1000 - 14 * 86400;

  let resume: HomeData["resume"] = null;
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null") as { currentId?: string; positionMs?: number } | null;
    const t = s?.currentId ? byId.get(s.currentId) : undefined;
    if (t) resume = { track: t, positionMs: Math.min(s?.positionMs ?? 0, Math.max(0, t.durationMs - 1000)) };
  } catch {
    /* oturum yok */
  }

  const week = aggregate(store, now - 7 * DAY, now);
  const mixes: Mix[] = [];
  const most = topLocal(all, store, byKey, 50);
  if (most.length >= 3) mixes.push({ id: "most", title: "En çok dinlediklerin", subtitle: `${most.length} şarkı`, tracks: most });
  const wk = topLocal(week, store, byKey, 50);
  // Geçmiş henüz kısaysa hafta ile tüm zamanlar aynı şarkıları verir; aynı listeyi iki kez gösterme.
  const sameAsMost = wk.length === most.length && wk.every((t, i) => t.id === most[i]?.id);
  if (wk.length >= 3 && !sameAsMost) mixes.push({ id: "week", title: "Bu haftanın favorileri", subtitle: "Son 7 günde en çok çaldıkların", tracks: wk });
  if (library.length >= 10) {
    const stale = library.filter((t) => {
      const m = store.meta[trackKey(t)];
      return !m || m.l < now - 30 * DAY;
    });
    const picked = seededShuffle(stale, dayKey(new Date(now))).slice(0, 50);
    if (picked.length >= 5) mixes.push({ id: "forgotten", title: "Unuttukların", subtitle: "Bir süredir çalmadığın şarkılar", tracks: picked });
  }
  const fresh = byAdded.slice(0, 30);
  if (fresh.length >= 3) mixes.push({ id: "new", title: "Yeni indirdiklerin", subtitle: `${fresh.length} şarkı`, tracks: fresh });

  const artists = new Map<string, number>();
  for (const [k, v] of all.tracks) {
    const ar = store.meta[k]?.ar;
    if (ar) artists.set(ar, (artists.get(ar) ?? 0) + v.plays);
  }
  const topArtist = [...artists.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  return {
    resume,
    recent,
    counts: {
      liked: likedCount,
      recentlyAdded: library.filter((t) => (t.added ?? 0) >= addedSince).length,
      downloaded: library.filter((t) => (t.path ?? "").includes("İndirilenler/")).length,
    },
    recentlyAdded,
    mixes,
    recognized: getRecognized(),
    topArtist,
    totalPlays,
    wrappedReady: totalPlays >= 5,
  };
}

function periodRange(period: WrappedPeriod, now: number) {
  const d = new Date(now);
  let from: Date;
  let label: string;
  if (period === "week") {
    from = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    label = "Bu hafta";
  } else if (period === "month") {
    from = new Date(d.getFullYear(), d.getMonth(), 1);
    const s = d.toLocaleDateString("tr-TR", { month: "long", year: "numeric" });
    label = s.charAt(0).toLocaleUpperCase("tr") + s.slice(1);
  } else {
    from = new Date(d.getFullYear(), 0, 1);
    label = String(d.getFullYear());
  }
  return { from: from.getTime(), label };
}

function persona(d: { totalPlays: number; uniqueTracks: number; topArtist?: ArtistStat; peakHour: number }): { title: string; blurb: string } {
  if (d.totalPlays < 5) return { title: "Yeni Başlayan", blurb: "Daha yeni ısınıyoruz. Dinledikçe resim netleşecek." };
  const share = d.topArtist ? d.topArtist.plays / d.totalPlays : 0;
  if (d.topArtist && share >= 0.45) return { title: "Sadık Hayran", blurb: `${d.topArtist.artist} bu dönemin başrolüydü; çalmaların %${Math.round(share * 100)}'i ona gitti.` };
  const ratio = d.uniqueTracks / d.totalPlays;
  if (d.totalPlays >= 20 && ratio >= 0.85) return { title: "Kaşif", blurb: "Neredeyse hiç tekrar yok: her seferinde yeni bir şarkı." };
  if (d.totalPlays >= 20 && ratio <= 0.3) return { title: "Tekrar Kralı", blurb: "Sevdiğin şarkıyı sonuna kadar yaşıyorsun, defalarca." };
  const h = d.peakHour;
  if (h >= 23 || h <= 4) return { title: "Gece Kuşu", blurb: "En çok gece geç saatlerde dinliyorsun." };
  if (h <= 9) return { title: "Erken Kalkan", blurb: "Günün müziği sabahın erken saatlerinde başlıyor." };
  if (h <= 16) return { title: "Gündüz Dinleyicisi", blurb: "Müzik gün ortasında sana eşlik ediyor." };
  return { title: "Akşam Ruhu", blurb: "Gün batarken en çok müzik açıyorsun." };
}

export function computeWrapped(store: HistoryStore, period: WrappedPeriod, library: LocalTrack[], now = Date.now()): Omit<WrappedData, "tint"> {
  const { from, label } = periodRange(period, now);
  const byKey = libraryByKey(library);
  const agg = aggregate(store, from, now);

  let totalMs = 0;
  let totalPlays = 0;
  for (const v of agg.tracks.values()) {
    totalMs += v.ms;
    totalPlays += v.plays;
  }

  const tracks = [...agg.tracks.entries()]
    .sort((a, b) => b[1].plays - a[1].plays || b[1].ms - a[1].ms)
    .map(([k, v]) => toStat(k, v, store.meta[k], byKey))
    .filter((t): t is TrackStat => !!t);

  const artistMap = new Map<string, ArtistStat & { bestPlays: number }>();
  for (const t of tracks) {
    const a = artistMap.get(t.artist) ?? { artist: t.artist, plays: 0, ms: 0, bestPlays: 0 };
    a.plays += t.plays;
    a.ms += t.ms;
    if (t.uri && t.plays > a.bestPlays) {
      a.bestPlays = t.plays;
      a.trackUri = t.uri;
    }
    artistMap.set(t.artist, a);
  }
  const artists = [...artistMap.values()]
    .sort((a, b) => b.plays - a.plays || b.ms - a.ms)
    .map(({ bestPlays: _b, ...a }) => {
      void _b;
      return a as ArtistStat;
    });

  const hourMinutes = agg.hours.map((ms) => Math.round((ms / 60000) * 10) / 10);
  const weekdayMinutes = agg.weekdays.map((ms) => Math.round((ms / 60000) * 10) / 10);
  const peakHour = hourMinutes.indexOf(Math.max(...hourMinutes));
  const peakWeekday = weekdayMinutes.indexOf(Math.max(...weekdayMinutes));

  const days = [...agg.dayMs.entries()].filter(([, ms]) => ms > 0).sort((a, b) => a[0].localeCompare(b[0]));
  let longest = 0;
  let run = 0;
  let prev = 0;
  for (const [dk] of days) {
    const [y, m, d] = dk.split("-").map(Number);
    const t = new Date(y, m - 1, d, 12).getTime();
    run = prev && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = t;
  }
  const top = days.length ? days.reduce((a, b) => (b[1] > a[1] ? b : a)) : null;
  let topDay: WrappedData["topDay"] = null;
  if (top) {
    const [y, m, d] = top[0].split("-").map(Number);
    topDay = { date: new Date(y, m - 1, d).toLocaleDateString("tr-TR", { day: "numeric", month: "long" }), minutes: Math.round(top[1] / 60000) };
  }

  const newDiscoveries = Object.entries(store.meta).filter(([k, m]) => agg.tracks.has(k) && m.f >= from).length;

  return {
    period,
    label,
    from,
    to: now,
    hasData: totalPlays > 0 || totalMs > 0,
    partial: store.since > from + DAY,
    totalMs,
    totalPlays,
    uniqueTracks: tracks.length,
    uniqueArtists: artists.length,
    activeDays: days.length,
    longestStreak: longest,
    topTracks: tracks.slice(0, 5),
    topArtists: artists.slice(0, 5),
    hourMinutes,
    weekdayMinutes,
    peakHour: Math.max(0, peakHour),
    peakWeekday: Math.max(0, peakWeekday),
    topDay,
    newDiscoveries,
    persona: persona({ totalPlays, uniqueTracks: tracks.length, topArtist: artists[0], peakHour: Math.max(0, peakHour) }),
  };
}

export function useHomeData(): HomeData {
  const { library } = usePlayer();
  const likedCount = useLikedKeys().length;
  const ver = useHistoryVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => computeHome(getHistory(), library, likedCount), [library, likedCount, ver]);
}

export function useWrapped(period: WrappedPeriod): WrappedData {
  const { library } = usePlayer();
  const ver = useHistoryVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const base = useMemo(() => computeWrapped(getHistory(), period, library), [period, library, ver]);
  const uri = base.topTracks[0]?.uri;
  const [tint, setTint] = useState<{ uri: string; color: string | null } | null>(null);
  useEffect(() => {
    if (!uri) return;
    let live = true;
    ViolaPlayer.getCover({ uri, size: 64 })
      .then((r) => live && setTint({ uri, color: r.color ?? null }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [uri]);
  return { ...base, tint: tint && tint.uri === uri ? tint.color : null };
}
