import test from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_OUTPUT, LIBRARY_PAGE, beginClaim, buildPeerQueue, findUpcoming, foldText, isStale, keyOf, libraryReply, libraryRev,
  mustYield, nextOutput, observeClaim, parseLibraryPage, parsePeerSnapshot, parseReply, peerErrorText, peerPosition,
  resolveQueue, rowsToTracks,
} from "../src/player/remote/logic.ts";

const input = (o = {}) => ({ peerOnline: true, peerHasTrack: false, peerPlaying: false, localPlaying: false, now: 1000, ...o });
const run = (steps, s = INITIAL_OUTPUT) => steps.reduce((st, i) => nextOutput(st, input(i)), s);
const PEER_PLAYS = { peerHasTrack: true, peerPlaying: true };

test("eski sürümün durumu varsayılanlarla çözülür", () => {
  const p = parsePeerSnapshot('{"type":"presence","idle":false,"playing":true,"title":"Şarkı","artist":"Grup","trackKey":"grup\\u0001şarkı","positionMs":83000,"durationMs":201000,"t":5}', 9);
  assert.equal(p.title, "Şarkı");
  assert.deepEqual([p.queue, p.volume, p.claim, p.version, p.receivedAt], [[], null, 0, 1, 9]);
  assert.equal(parsePeerSnapshot('{"type":"ping"}', 1), null);
  assert.equal(parsePeerSnapshot("bozuk", 1), null);
});

test("karşı konum yalnız çalarken ilerler, süreyi aşmaz; uzun sessizlik bayattır", () => {
  const p = { idle: false, playing: true, positionMs: 83_000, durationMs: 201_000, receivedAt: 1_000_000 };
  assert.equal(peerPosition(p, 1_004_500), 87_500);
  assert.equal(peerPosition(p, 1_500_000), 201_000);
  assert.equal(peerPosition({ ...p, playing: false }, 1_020_000), 83_000);
  assert.equal(isStale(p, 1_010_000), false);
  assert.equal(isStale(p, 1_050_000), true);
  assert.equal(isStale({ ...p, playing: false }, 9_000_000), false);
});

test("çıkış: karşı cihaz çalıyorsa varsayılan orası, yoksa bu cihaz", () => {
  assert.equal(run([{}]).output, "local");
  assert.equal(run([PEER_PLAYS]).output, "peer");
  assert.equal(run([{ ...PEER_PLAYS, localPlaying: true }]).output, "local");
  assert.equal(run([PEER_PLAYS, { peerHasTrack: true }]).output, "peer", "duraklatınca değişmez");
  assert.equal(run([PEER_PLAYS, {}]).output, "local", "karşı cihaz boşalınca döner");
});

test("çıkış: bağlantı kopunca bu cihaza düşer ve elle seçim unutulur", () => {
  const s = nextOutput({ ...INITIAL_OUTPUT, output: "peer", manual: true }, input({ peerOnline: false }));
  assert.deepEqual([s.output, s.manual], ["local", false]);
  assert.equal(nextOutput(s, input(PEER_PLAYS)).output, "peer");
});

test("çıkış: elle seçim korunur, yalnız yeni başlayan çalma değiştirir", () => {
  const manual = { ...INITIAL_OUTPUT, manual: true, peerPlaying: true };
  assert.equal(nextOutput(manual, input(PEER_PLAYS)).output, "local");
  assert.equal(run([PEER_PLAYS, { peerHasTrack: true }, PEER_PLAYS], manual).output, "peer");
  const peer = { ...INITIAL_OUTPUT, output: "peer", manual: true };
  assert.equal(nextOutput(peer, input()).output, "peer", "boş cihaz elle seçilebilir");
  assert.equal(nextOutput(peer, input({ localPlaying: true })).output, "local");
});

test("çıkış: devir sürerken otomatik kurallar bekler", () => {
  const held = { ...INITIAL_OUTPUT, holdUntil: 5000 };
  assert.equal(nextOutput(held, input(PEER_PLAYS)).output, "local");
  assert.equal(nextOutput(held, input({ ...PEER_PLAYS, now: 5001 })).output, "peer");
});

test("tek kaynak: son başlayan kazanır, eşitlikte telefon", () => {
  let phone = beginClaim({ mine: 0, seen: 0 }, 1e9);
  let pc = observeClaim({ mine: 0, seen: 0 }, phone.mine);
  pc = beginClaim(pc, 1e9);
  assert.equal(mustYield(phone, pc.mine, "phone"), true);
  assert.equal(mustYield(pc, phone.mine, "pc"), false);
  // İkisi aynı anda başlarsa tam olarak biri susar.
  const a = beginClaim({ mine: 0, seen: 4 }, 1e9);
  const b = beginClaim({ mine: 0, seen: 4 }, 1e9);
  assert.deepEqual([mustYield(a, b.mine, "phone"), mustYield(b, a.mine, "pc")], [false, true]);
  assert.equal(mustYield(a, 0, "pc"), false, "eski sürüm susturmaz");
});

test("tek kaynak: şarkı geçişi yeni kimlik almaz, susturulduktan sonra başlatmak alır", () => {
  const s = beginClaim({ mine: 0, seen: 0 }, 1e9);
  assert.equal(beginClaim(s, 200), s);
  assert.equal(beginClaim(observeClaim(s, 9), 200).mine, 10);
});

test("karşı kuyruk: olmayanlar atılır, hedef yoksa sonraki ilk uygun, pencere sınırlı", () => {
  const keys = ["a", "b", "c", "d"];
  assert.deepEqual(buildPeerQueue(keys, 1, null), { key: "b", queue: keys });
  assert.deepEqual(buildPeerQueue(keys, 1, (k) => k !== "b"), { key: "c", queue: ["a", "c", "d"] });
  assert.equal(buildPeerQueue(keys, 3, (k) => k !== "d"), null);
  assert.equal(buildPeerQueue(keys, 9, null), null);
  const many = Array.from({ length: 1000 }, (_, i) => `k${i}`);
  const q = buildPeerQueue(many, 500, null);
  assert.equal(q.queue.length, 200);
  assert.ok(q.queue.includes("k500"));
});

test("alıcı kuyruğu anahtarla kurar", () => {
  const byKey = new Map([["a", 1], ["c", 3]]);
  assert.deepEqual(resolveQueue(byKey, "c", ["a", "b", "c"]), { tracks: [1, 3], index: 1 });
  assert.deepEqual(resolveQueue(byKey, "c", ["a"]), { tracks: [3], index: 0 });
  assert.equal(resolveQueue(byKey, "b", ["a", "b"]), null);
});

test("kuyrukta atlama: sıra tutmazsa anahtarla bulunur", () => {
  assert.equal(findUpcoming(["x", "y", "x"], "x", 3), 3);
  assert.equal(findUpcoming(["y", "x"], "x", 1), 2);
  assert.equal(findUpcoming(["y"], "x", 1), -1);
});

test("kütüphane sayfaları gidip gelir; değişmediyse satır yollanmaz", () => {
  const rows = Array.from({ length: LIBRARY_PAGE + 5 }, (_, i) => [`Sanatçı ${i}`, `Şarkı ${i}`, 200 + i]);
  const rev = libraryRev(rows);
  const wire = (r) => parseLibraryPage(parseReply(JSON.stringify(r)));
  const first = wire(libraryReply(rows, rev, 0, ""));
  const second = wire(libraryReply(rows, rev, 1, ""));
  assert.deepEqual([first.pages, first.rows.length, second.rows.length], [2, LIBRARY_PAGE, 5]);
  assert.deepEqual([...first.rows, ...second.rows], rows);
  assert.equal(wire(libraryReply(rows, rev, 0, rev)).same, true);
  assert.notEqual(libraryRev([...rows.slice(1), ["yeni", "şarkı", 1]]), rev);
  assert.equal(wire({ ok: false, error: "unsupported" }), null);
  // Köprünün 512 KB sınırı: çok uzun adlarla dolu bir sayfa bile sığar.
  const long = Array.from({ length: LIBRARY_PAGE }, () => ["ş".repeat(80), "ğ".repeat(160), 300]);
  assert.ok(Buffer.byteLength(JSON.stringify(libraryReply(long, "r", 0, ""))) < 512 * 1024);
});

test("aynı anahtarlı kopyalar tek satır olur; arama Türkçe harfleri katlar", () => {
  assert.equal(rowsToTracks([["A", "B", 1], ["a", "b", 2]]).length, 1);
  assert.equal(keyOf({ artist: "Adeyyo", title: "X" }), "adeyyo\u0001x");
  assert.equal(foldText("IŞIK Çağrı"), "isik cagri");
});

test("hata metinleri", () => {
  for (const code of ["unsupported", "badaction", "invalid"]) assert.match(peerErrorText(code, "pc"), /güncel değil/);
  assert.equal(peerErrorText("notfound", "pc"), "Bu şarkı bilgisayarda yok");
  assert.match(peerErrorText("notfound", "phone", "queue"), /Sıra/);
});
