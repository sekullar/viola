import test from "node:test";
import assert from "node:assert/strict";
import { attachStreams, peerErrorText, streamInfo, streamOrder } from "../src/player/remote/logic.ts";
import { ephemeralTrack, isEphemeral, persistentIds, rememberEphemeral } from "../src/player/ephemeral.ts";

const track = (n) => ({ title: n.toUpperCase(), artist: "X", durationMs: 1000.4 });
const phone = new Set(["b"]);
const order = (keys, target, can = () => true) => streamOrder(keys, target, (k) => phone.has(k), can);

test("akış sırası: istenen şarkı ve sonrası önce; telefonda olan, akıtılamayan ve yinelenen çıkar", () => {
  assert.deepEqual(order(["a", "b", "c", "d", "c"], "c"), ["c", "d", "a"]);
  assert.deepEqual(order(["a", "b", "c"], "b"), ["c", "a"], "istenen telefonda var");
  assert.deepEqual(order([], "a"), ["a"], "kuyruksuz komut");
  assert.deepEqual(order(["a", "c"], "a", (k) => k !== "a"), ["c"]);
  assert.deepEqual(order(["b"], "b"), []);
});

test("akış bilgisi: jeton varsa adresli, yoksa yalnız künye", () => {
  const bases = ["http://192.168.1.5:47921", "http://10.0.0.5:47921"];
  assert.deepEqual(streamInfo(track("a"), bases, "t0"), {
    key: "x\u0001a", title: "A", artist: "X", durationMs: 1000,
    url: "http://192.168.1.5:47921/viola/stream/t0", coverUrl: "http://192.168.1.5:47921/viola/cover/t0", alts: ["http://10.0.0.5:47921"],
  });
  assert.equal("alts" in streamInfo(track("a"), bases.slice(0, 1), "t0"), false);
  assert.deepEqual(streamInfo(track("a"), bases, undefined), { key: "x\u0001a", title: "A", artist: "X", durationMs: 1000 });
});

test("komuta ekleme: istenen şarkı `stream`, öbürleri `streams`; gerekmeyen alan eklenmez", () => {
  const [a, c] = ["a", "c"].map((n) => streamInfo(track(n), ["http://10.0.0.5:1"], n));
  const cmd = { type: "cmd", action: "playTrack", key: a.key, queue: [a.key, c.key] };
  assert.deepEqual(attachStreams(cmd, a.key, [a, c]), { ...cmd, stream: a, streams: [c] });
  assert.deepEqual(attachStreams(cmd, a.key, [a]), { ...cmd, stream: a });
  assert.deepEqual(attachStreams(cmd, a.key, [c]), { ...cmd, streams: [c] });
  assert.deepEqual(attachStreams(cmd, a.key, []), cmd);
});

test("akış hataları anlaşılır metne çevrilir", () => {
  assert.match(peerErrorText("streamlan", "phone"), /aynı Wi-Fi/);
  assert.match(peerErrorText("streamdisabled", "phone"), /Bilgisayardan akış/);
  assert.match(peerErrorText("streamfile", "phone"), /akıtılamıyor/);
});

test("geçici şarkı: kuyrukta görünür, kayıtlı oturuma yazılmaz, bilgisi değişmez nesnedir", () => {
  rememberEphemeral([{ id: "pc:ab12", title: "A", artist: "X", durationMs: 9 }, { id: "42", title: "yerel", artist: "", durationMs: 1 }]);
  const t = ephemeralTrack("pc:ab12");
  assert.deepEqual([t.title, t.durationMs, t.uri], ["A", 9, "violapc://track/ab12"]);
  assert.ok(isEphemeral(t));
  assert.equal(ephemeralTrack("42"), null, "yerel şarkı geçici sayılmaz");
  rememberEphemeral([{ id: "pc:ab12", title: "A", artist: "X", durationMs: 9 }]);
  assert.equal(ephemeralTrack("pc:ab12"), t);
  assert.deepEqual(persistentIds(["1", "pc:ab12", "2"]), ["1", "2"]);
});
