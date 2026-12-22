import test from "node:test";
import assert from "node:assert/strict";
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_MIN_INTERVAL_MS,
  buildPresenceMessage,
  decidePresenceSend,
  extrapolatePositionMs,
  findTrackByKey,
  hasTrackKey,
  makeTrackKey,
  parseBridgeReply,
  parsePeerRequest,
  parsePresenceMessage,
} from "../src/engine/presence.ts";

test("trackKey küçük harf + \\u0001 ayracı ile üretilir ve kütüphanede eşlenir", () => {
  const tracks = [
    { id: "1", artist: "Kevin MacLeod", title: "Local Forecast" },
    { id: "2", artist: "Daft Punk", title: "Instant Crush" },
  ];
  const key = makeTrackKey({ artist: "Daft Punk", title: "Instant Crush" });
  assert.equal(key, "daft punk\u0001instant crush");
  assert.equal(hasTrackKey(tracks, key), true);
  assert.equal(hasTrackKey(tracks, "DAFT PUNK\u0001INSTANT CRUSH"), true);
  assert.equal(hasTrackKey(tracks, "unknown\u0001track"), false);
  assert.equal(hasTrackKey(tracks, ""), false);

  const match = findTrackByKey(tracks, key);
  assert.equal(match?.index, 1);
  assert.equal(match?.track.id, "2");
});

test("extrapolatePositionMs yalnızca çalarken ilerletir ve süreyle sınırlar", () => {
  const playing = {
    idle: false,
    playing: true,
    positionMs: 83_000,
    durationMs: 201_000,
    receivedAt: 1_000_000,
  };
  assert.equal(extrapolatePositionMs(playing, 1_004_500), 87_500);
  assert.equal(extrapolatePositionMs(playing, 1_500_000), 201_000);
  assert.equal(extrapolatePositionMs(playing, 999_000), 83_000);

  const paused = { ...playing, playing: false };
  assert.equal(extrapolatePositionMs(paused, 1_020_000), 83_000);

  const idle = { ...playing, idle: true };
  assert.equal(extrapolatePositionMs(idle, 1_020_000), 0);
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

test("parsePresenceMessage aktif ve idle mesajları doğru ayrıştırır", () => {
  const raw = JSON.stringify({
    type: "presence",
    idle: false,
    playing: true,
    title: "Song",
    artist: "Band",
    trackKey: "band\u0001song",
    positionMs: 83000,
    durationMs: 201000,
    t: 5555,
  });
  const parsed = parsePresenceMessage(raw, 9999, "phone", (k) => k === "band\u0001song");
  assert.deepEqual(parsed, {
    remoteT: 5555,
    presence: {
      device: "phone",
      idle: false,
      playing: true,
      title: "Song",
      artist: "Band",
      trackKey: "band\u0001song",
      positionMs: 83000,
      durationMs: 201000,
      receivedAt: 9999,
      playedLocalKnown: true,
    },
  });

  const idleParsed = parsePresenceMessage('{"type":"presence","idle":true,"t":6000}', 10_000, "phone", () => true);
  assert.equal(idleParsed?.presence.idle, true);
  assert.equal(idleParsed?.presence.playing, false);
  assert.equal(idleParsed?.presence.playedLocalKnown, false);

  assert.equal(parsePresenceMessage('{"type":"ping"}', 1, "phone", () => false), null);
  assert.equal(parsePresenceMessage("not-json", 1, "phone", () => false), null);
});

test("parsePeerRequest ve parseBridgeReply geçerli/geçersiz mesajları işler", () => {
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"toggle"}'), { type: "cmd", action: "toggle" });
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"seek","value":45123.6}'), {
    type: "cmd",
    action: "seek",
    value: 45124,
  });
  assert.deepEqual(parsePeerRequest('{"type":"cmd","action":"volume","value":1.5}'), {
    type: "cmd",
    action: "volume",
    value: 1,
  });
  assert.equal(parsePeerRequest('{"type":"cmd","action":"seek"}'), null);
  assert.equal(parsePeerRequest('{"type":"cmd","action":"unknown"}'), null);

  assert.deepEqual(
    parsePeerRequest('{"type":"handoff","trackKey":"Art\\u0001Title","positionMs":12000,"play":false}'),
    { type: "handoff", trackKey: "art\u0001title", positionMs: 12000, play: false },
  );
  assert.equal(parsePeerRequest('{"type":"handoff","trackKey":""}'), null);

  assert.deepEqual(parseBridgeReply('{"ok":true}'), { ok: true });
  assert.deepEqual(parseBridgeReply('{"ok":false,"error":"notpaired"}'), { ok: false, error: "notpaired" });
  assert.deepEqual(parseBridgeReply("bad"), { ok: false, error: "invalid" });
});
