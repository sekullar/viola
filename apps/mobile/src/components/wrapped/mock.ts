import type { WrappedData, WrappedPeriod } from "../../player/statsTypes";

const DAY = 24 * 3_600_000;
const NOW = Date.now();

const BASE_TRACKS = [
  { key: "madrigal\u0001sakin ol", title: "Sakin Ol", artist: "Madrigal", plays: 46, ms: 46 * 214_000, lastPlayed: NOW - 15 * 60_000, uri: "mock://track/m1" },
  { key: "the weeknd\u0001after hours", title: "After Hours", artist: "The Weeknd", plays: 34, ms: 34 * 361_000, lastPlayed: NOW - 3 * 3_600_000, uri: "mock://track/m3" },
  { key: "dolu kadehi ters tut\u0001yalan", title: "Yalan", artist: "Dolu Kadehi Ters Tut", plays: 29, ms: 29 * 238_000, lastPlayed: NOW - 8 * 3_600_000, uri: "mock://track/m2" },
  { key: "mor ve ötesi\u0001bir derdim var", title: "Bir Derdim Var", artist: "Mor ve Ötesi", plays: 24, ms: 24 * 216_000, lastPlayed: NOW - DAY, uri: "mock://track/m4" },
  { key: "tame impala\u0001breathe deeper", title: "Breathe Deeper", artist: "Tame Impala", plays: 19, ms: 19 * 372_000, lastPlayed: NOW - 2 * DAY, uri: "mock://track/m6" },
];

const BASE_ARTISTS = [
  { artist: "Madrigal", plays: 78, ms: 285 * 60_000, trackUri: "mock://track/m1" },
  { artist: "The Weeknd", plays: 54, ms: 242 * 60_000, trackUri: "mock://track/m3" },
  { artist: "Dolu Kadehi Ters Tut", plays: 47, ms: 190 * 60_000, trackUri: "mock://track/m2" },
  { artist: "Mor ve Ötesi", plays: 36, ms: 146 * 60_000, trackUri: "mock://track/m4" },
  { artist: "Tame Impala", plays: 28, ms: 124 * 60_000, trackUri: "mock://track/m6" },
];

/** Yalnızca URL'de `?mock=1` olduğunda kullanılan gerçekçi Wrapped verisi. */
export function getMockWrapped(period: WrappedPeriod): WrappedData {
  const mult = period === "week" ? 1 : period === "month" ? 4 : 18;

  const hourBase = [
    42, 28, 12, 4, 2, 0, 5, 14, 29, 36, 22, 18,
    25, 31, 27, 34, 44, 58, 66, 74, 82, 95, 118, 86,
  ];
  const weekdayBase = [74, 62, 88, 79, 134, 158, 112];

  const label =
    period === "week" ? "Bu Hafta" : period === "month" ? "Aralık 2026" : "2026";
  const spanDays = period === "week" ? 7 : period === "month" ? 30 : 365;

  return {
    period,
    label,
    from: NOW - spanDays * DAY,
    to: NOW,
    hasData: true,
    partial: period !== "week",
    totalMs: Math.round(707 * mult * 60_000),
    totalPlays: Math.round(186 * mult),
    uniqueTracks: Math.round(64 * (period === "week" ? 1 : period === "month" ? 2.6 : 6.4)),
    uniqueArtists: Math.round(27 * (period === "week" ? 1 : period === "month" ? 2.2 : 4.8)),
    activeDays: period === "week" ? 6 : period === "month" ? 24 : 218,
    longestStreak: period === "week" ? 5 : period === "month" ? 14 : 39,
    topTracks: BASE_TRACKS.map((t) => ({
      ...t,
      plays: Math.max(1, Math.round(t.plays * (mult === 1 ? 1 : mult * 0.72))),
      ms: Math.round(t.ms * (mult === 1 ? 1 : mult * 0.72)),
    })),
    topArtists: BASE_ARTISTS.map((a) => ({
      ...a,
      plays: Math.max(1, Math.round(a.plays * (mult === 1 ? 1 : mult * 0.75))),
      ms: Math.round(a.ms * (mult === 1 ? 1 : mult * 0.75)),
    })),
    hourMinutes: hourBase.map((m) => Math.round(m * (mult === 1 ? 0.55 : mult * 0.45))),
    weekdayMinutes: weekdayBase.map((m) => Math.round(m * (mult === 1 ? 1 : mult * 0.8))),
    peakHour: 22,
    peakWeekday: 5, // Cumartesi
    topDay: {
      date: period === "week" ? "5 Aralık" : period === "month" ? "14 Kasım" : "19 Temmuz",
      minutes: period === "week" ? 158 : period === "month" ? 214 : 342,
    },
    newDiscoveries: period === "week" ? 19 : period === "month" ? 73 : 312,
    persona: {
      title: "Gece Yolcusu",
      blurb:
        "Şehir sustuğunda senin kulaklığın konuşuyor. Melankolik synth'ler ve derin nakaratlarla gece yarısını sabaha bağlıyorsun.",
    },
    tint: "#c026d3",
  };
}
