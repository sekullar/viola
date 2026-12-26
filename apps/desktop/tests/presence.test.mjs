import test from "node:test";
import assert from "node:assert/strict";
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_MIN_INTERVAL_MS,
  buildPresenceMessage,
  decidePresenceSend,
  makeTrackKey,
  parsePeerRequest,
} from "../src/engine/presence.ts";
import { keyOf, parsePeerSnapshot } from "../../mobile/src/player/remote/logic.ts";

test("trackKey küçük harf + \\u0001 ayracı ile üretilir, ortak anahtarla aynıdır", () => {
  const t = { artist: "Daft Punk", title: "Instant Crush" };
  assert.equal(makeTrackKey(t), "daft punk\u0001instant crush");
  assert.equal(makeTrackKey(t), keyOf(t));
});

test("decidePresenceSend: 250ms tickleri atlar, 10 sn çapada ve değişimde gönderir, 1/sn hız sınırı uygular", () => {
  const t0 = 10_000;
  const first = buildPresenceMessage(
    { hasTrack: true, playing: true, title: "A", artist: "X", positionMs: 1000, durationMs: 200_000 },
    t0,
  );
  assert.deepEqual(decidePresenceSend(null, first, t0), { kind: "send" });
  let sent = { message: first, sentAt: t0 };

  // Normal oynatma ticki (250ms sonra) atlanır
  const tick250 = buildPresenceMessage(
    { hasTrack: true, playing: true, title: "A", artist: "X", positionMs: 1250, durationMs: 200_000 },
    t0 + 250,
  );
  assert.deepEqual(decidePresenceSend(sent, tick250, t0 + 250), { kind: "skip" });

  // 1 sn dolmadan durum değişirse ertelenir (defer)
  const pausedEarly = buildPresenceMessage(
    { hasTrack: true, playing: false, title: "A", artist: "X", positionMs: 1400, durationMs: 200_000 },
    t0 + 400,
  );
  assert.deepEqual(decidePresenceSend(sent, pausedEarly, t0 + 400), {
    kind: "defer",
    waitMs: PRESENCE_MIN_INTERVAL_MS - 400,
  });

  // 1 sn dolduğunda aynı değişim gönderilir
  assert.deepEqual(decidePresenceSend(sent, pausedEarly, t0 + 1000), { kind: "send" });

  // force=true hız sınırını beklemeden hemen gönderir (komut yanıtı / kapanış)
  assert.deepEqual(decidePresenceSend(sent, pausedEarly, t0 + 200, { force: true }), { kind: "send" });

  // 10 sn çapa: çalarken 9999ms'de skip, 10000ms'de send
  const beforeHb = buildPresenceMessage(
    { hasTrack: true, playing: true, title: "A", artist: "X", positionMs: 10_999, durationMs: 200_000 },
    t0 + PRESENCE_HEARTBEAT_MS - 1,
  );
  assert.deepEqual(decidePresenceSend(sent, beforeHb, t0 + PRESENCE_HEARTBEAT_MS - 1), { kind: "skip" });

  const onHb = buildPresenceMessage(
    { hasTrack: true, playing: true, title: "A", artist: "X", positionMs: 11_000, durationMs: 200_000 },
    t0 + PRESENCE_HEARTBEAT_MS,
  );
  assert.deepEqual(decidePresenceSend(sent, onHb, t0 + PRESENCE_HEARTBEAT_MS), { kind: "send" });

  // İleri sarma (seek): 1500ms sonra konum 30 sn ileri alınmış
  const seeked = buildPresenceMessage(
    { hasTrack: true, playing: true, title: "A", artist: "X", positionMs: 32_500, durationMs: 200_000 },
    t0 + 1500,
  );
  assert.deepEqual(decidePresenceSend(sent, seeked, t0 + 1500), { kind: "send" });

  // Duraklatılmışken 10 sn geçse de heartbeat gönderilmez; ancak seek yapılırsa gönderilir
  const pausedState = buildPresenceMessage(
    { hasTrack: true, playing: false, title: "A", artist: "X", positionMs: 5000, durationMs: 200_000 },
    t0 + 2000,
  );
  sent = { message: pausedState, sentAt: t0 + 2000 };
  assert.deepEqual(
    decidePresenceSend(sent, { ...pausedState, t: t0 + 20_000 }, t0 + 20_000),
    { kind: "skip" },
  );
  const pausedSeek = buildPresenceMessage(
    { hasTrack: true, playing: false, title: "A", artist: "X", positionMs: 9000, durationMs: 200_000 },
    t0 + 4000,
  );
  assert.deepEqual(decidePresenceSend(sent, pausedSeek, t0 + 4000), { kind: "send" });

  // Ardışık idle tekrar gönderilmez
  const idleMsg = buildPresenceMessage({ hasTrack: false, playing: false }, t0 + 5000);
  sent = { message: idleMsg, sentAt: t0 + 5000 };
  assert.deepEqual(
    decidePresenceSend(sent, buildPresenceMessage({ hasTrack: false, playing: false }, t0 + 20_000), t0 + 20_000),
    { kind: "skip" },
  );
});

test("kuyruk ve ses değişimi durum yollatır; v2 alanları karşı tarafta aynen çözülür", () => {
  const base = { hasTrack: true, playing: true, title: "A", artist: "X", positionMs: 1000, durationMs: 200_000 };
  const queue = [{ title: "B", artist: "Y", key: "y\u0001b" }];
  const msg = buildPresenceMessage({ ...base, queue, volume: 0.456, claim: 7, v: 2 }, 5000);
  const sent = { message: msg, sentAt: 5000 };
  assert.equal(decidePresenceSend(sent, buildPresenceMessage({ ...base, queue, volume: 0.456, claim: 7, v: 2, positionMs: 3000 }, 7000), 7000).kind, "skip");
  assert.equal(decidePresenceSend(sent, { ...msg, positionMs: 3000, volume: 0.9 }, 7000).kind, "send");
  assert.equal(decidePresenceSend(sent, { ...msg, positionMs: 3000, queue: [] }, 7000).kind, "send");

  const snap = parsePeerSnapshot(JSON.stringify(msg), 1);
  assert.deepEqual([snap.volume, snap.claim, snap.version, snap.queue], [0.46, 7, 2, queue]);
  // Boştayken de ses ve kimlik bildirilir.
  const idle = parsePeerSnapshot(buildPresenceMessage({ hasTrack: false, playing: false, volume: 0.5, claim: 7, v: 2 }, 1), 1);
  assert.deepEqual([idle.idle, idle.volume, idle.claim], [true, 0.5, 7]);
});

test("parsePeerRequest: v1 komutları", () => {
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"toggle"}'), { type: "cmd", action: "toggle" });
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"seek","value":45123.6}'), { type: "cmd", action: "seek", value: 45124 });
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"volume","value":1.5}'), { type: "cmd", action: "volume", value: 1 });
  assert.deepEqual(
    parsePeerRequest('{"type":"handoff","trackKey":"Art\\u0001Title","positionMs":12000,"play":false}'),
    { type: "handoff", trackKey: "art\u0001title", positionMs: 12000, play: false, queue: [] },
  );
});

test("parsePeerRequest: v2 komutları", () => {
  assert.deepEqual(parsePeerRequest({ type: "cmd", action: "playTrack", key: "A\u0001B", queue: ["A\u0001B", 5, "c\u0001d"] }), {
    type: "cmd", action: "playTrack", key: "a\u0001b", queue: ["a\u0001b", "c\u0001d"],
  });
  for (const action of ["queueAdd", "queueNext"]) {
    assert.deepEqual(parsePeerRequest({ type: "cmd", action, key: "K" }), { type: "cmd", action, key: "k" });
  }
  assert.deepEqual(parsePeerRequest({ type: "cmd", action: "skipTo", key: "k", offset: 3 }), { type: "cmd", action: "skipTo", key: "k", offset: 3 });
  assert.deepEqual(parsePeerRequest({ type: "cmd", action: "library", page: 1 }), { type: "cmd", action: "library", page: 1, since: "" });
});

test("parsePeerRequest: akış jetonu isteği", () => {
  assert.deepEqual(parsePeerRequest({ type: "cmd", action: "stream", keys: ["A\u0001B", 4] }), { type: "cmd", action: "stream", keys: ["a\u0001b"] });
  assert.equal(parsePeerRequest({ type: "cmd", action: "stream", keys: Array(50).fill("k") }).keys.length, 5);
  assert.deepEqual(parsePeerRequest({ type: "cmd", action: "stream" }), { error: "badvalue" });
});

test("parsePeerRequest: bilinmeyen eylem ile bozuk alan ayrı hata verir", () => {
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"future"}'), { error: "unsupported" });
  assert.deepEqual(parsePeerRequest('{"type":"future"}'), { error: "unsupported" });
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"seek"}'), { error: "badvalue" });
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"playTrack"}'), { error: "badvalue" });
  assert.deepEqual(parsePeerRequest('{"type":"handoff","trackKey":""}'), { error: "badvalue" });
  assert.deepEqual(parsePeerRequest("not-json"), { error: "badvalue" });
});
