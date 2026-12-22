import type { LocalTrack } from "../../player/native";
import type { HomeData, Mix, TrackStat } from "../../player/statsTypes";

const NOW = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function mockTrack(id: string, title: string, artist: string, album: string, durationSec: number): LocalTrack {
  return {
    id,
    title,
    artist,
    album,
    durationMs: durationSec * 1000,
    albumId: Number(id.replace(/\D/g, "")) || 1,
    uri: `mock://track/${id}`,
    added: Math.floor((NOW - 2 * DAY) / 1000),
  };
}

const t1 = mockTrack("m1", "Sakin Ol", "Madrigal", "Neogazino", 214);
const t2 = mockTrack("m2", "Yalan", "Dolu Kadehi Ters Tut", "DKTT", 238);
const t3 = mockTrack("m3", "After Hours", "The Weeknd", "After Hours", 361);
const t4 = mockTrack("m4", "Bir Derdim Var", "Mor ve Ötesi", "Dünya Yalan Söylüyor", 216);
const t5 = mockTrack("m5", "Nalan", "Emir Can İğrek", "Nalan", 198);
const t6 = mockTrack("m6", "Breathe Deeper", "Tame Impala", "The Slow Rush", 372);
const t7 = mockTrack("m7", "Fırtınadayım", "Mabel Matiz", "Maya", 274);
const t8 = mockTrack("m8", "505", "Arctic Monkeys", "Favourite Worst Nightmare", 253);

const recent: TrackStat[] = [
  { key: "madrigal\u0001sakin ol", title: t1.title, artist: t1.artist, plays: 42, ms: 42 * t1.durationMs, lastPlayed: NOW - 12 * 60_000, uri: t1.uri, track: t1 },
  { key: "the weeknd\u0001after hours", title: t3.title, artist: t3.artist, plays: 31, ms: 31 * t3.durationMs, lastPlayed: NOW - 48 * 60_000, uri: t3.uri, track: t3 },
  { key: "dolu kadehi ters tut\u0001yalan", title: t2.title, artist: t2.artist, plays: 27, ms: 27 * t2.durationMs, lastPlayed: NOW - 2 * HOUR, uri: t2.uri, track: t2 },
  { key: "mor ve ötesi\u0001bir derdim var", title: t4.title, artist: t4.artist, plays: 23, ms: 23 * t4.durationMs, lastPlayed: NOW - 5 * HOUR, uri: t4.uri, track: t4 },
  { key: "tame impala\u0001breathe deeper", title: t6.title, artist: t6.artist, plays: 19, ms: 19 * t6.durationMs, lastPlayed: NOW - 9 * HOUR, uri: t6.uri, track: t6 },
  { key: "mabel matiz\u0001fırtınadayım", title: t7.title, artist: t7.artist, plays: 16, ms: 16 * t7.durationMs, lastPlayed: NOW - 16 * HOUR, uri: t7.uri, track: t7 },
  { key: "arctic monkeys\u0001505", title: t8.title, artist: t8.artist, plays: 14, ms: 14 * t8.durationMs, lastPlayed: NOW - DAY, uri: t8.uri, track: t8 },
  { key: "emir can iğrek\u0001nalan", title: t5.title, artist: t5.artist, plays: 12, ms: 12 * t5.durationMs, lastPlayed: NOW - 2 * DAY, uri: t5.uri, track: t5 },
];

const mixes: Mix[] = [
  {
    id: "most",
    title: "En çok dinlediklerin",
    subtitle: "5 şarkı",
    tracks: [t1, t3, t2, t4, t6],
  },
  {
    id: "week",
    title: "Bu haftanın favorileri",
    subtitle: "4 şarkı",
    tracks: [t3, t1, t7, t5],
  },
  {
    id: "forgotten",
    title: "Unuttukların",
    subtitle: "3 şarkı",
    tracks: [t4, t8, t6],
  },
  {
    id: "new",
    title: "Yeni indirdiklerin",
    subtitle: "3 şarkı",
    tracks: [t5, t7, t2],
  },
];

/** Yalnızca URL'de `?mock=1` olduğunda kullanılan Anasayfa verisi. */
export const MOCK_HOME: HomeData = {
  resume: {
    track: t1,
    positionMs: 124_000,
  },
  recent,
  counts: {
    liked: 38,
    recentlyAdded: 14,
    downloaded: 86,
  },
  recentlyAdded: [t5, t7, t2, t1, t3],
  mixes,
  recognized: [],
  topArtist: null,
  totalPlays: 418,
  wrappedReady: true,
};
