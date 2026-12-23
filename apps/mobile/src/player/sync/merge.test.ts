import { describe, it } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore Node 26 executes the explicit .ts specifier directly; desktop includes this shared test path in tsc.
import { emptyState, extrasAdd, extrasAddMany, fromWire, likeToggle, listAdd, listCreate, listDelete, listRename, merge, migrateLegacy, prune, toWire, view } from "./merge.ts";

describe("sync merge", () => {
  it("birleşmeli, değişmeli ve idempotenttir", () => {
    const a = likeToggle(emptyState("a"), "x", 10), b = likeToggle(emptyState("b"), "y", 11);
    assert.deepEqual(merge(a, b), merge(b, a)); assert.deepEqual(merge(a, merge(b, a)), merge(merge(a, b), a)); assert.deepEqual(merge(a, a), a);
  });
  it("bağımsız cihaz değişikliklerini kayıpsız birleştirir", () => {
    let a = listCreate(emptyState("a"), "lid", "L", 1), b = a;
    a = listAdd(a, "lid", "first", 2); b = listAdd(b, "lid", "second", 3); b = likeToggle(b, "song", 4); b = extrasAdd(b, "folder", "extra", 5);
    assert.deepEqual(view(merge(a, b)).lists.L, ["first", "second"]); assert.deepEqual(view(merge(a, b)).liked, ["song"]); assert.deepEqual(view(merge(a, b)).extras.folder, ["extra"]);
  });
  it("silme ve yeniden eklemede en yeni stamp kazanır", () => {
    const on = likeToggle(emptyState("a"), "x", 1), off = likeToggle(on, "x", 2), restored = likeToggle(off, "x", 3);
    assert.deepEqual(view(merge(on, off)).liked, []); assert.deepEqual(view(merge(off, restored)).liked, ["x"]);
    const base = listCreate(emptyState("a"), "l", "L", 1), del = listDelete(base, "l", 2);
    assert.equal(view(merge(base, del)).lists.L, undefined);
  });
  it("eşzamanlı yeniden adlandırmayı deterministik çözer", () => {
    const base = listCreate(emptyState("seed"), "l", "Old", 1), a = listRename({ ...base, deviceId: "a" }, "l", "Phone", 5), b = listRename({ ...base, deviceId: "b" }, "l", "Desktop", 5);
    assert.deepEqual(view(merge(a, b)), view(merge(b, a))); assert.equal(view(merge(a, b)).lists.Desktop?.length, 0);
  });
  it("aynı adla oluşturulmuş farklı listeleri birleştirmez", () => {
    const a = listAdd(listCreate(emptyState("a"), "a1", "Mix", 1), "a1", "x", 2), b = listAdd(listCreate(emptyState("b"), "b1", "Mix", 1), "b1", "y", 2);
    assert.deepEqual(view(merge(a, b)).lists, { Mix: ["x"], "Mix (2)": ["y"] });
  });
  it("eski veriyi ve sıraları koruyarak dönüştürür", () => {
    const s = migrateLegacy("d", ["new", "old"], { P: ["one", "two"] }, { F: ["x", "y"] });
    assert.deepEqual(view(s).liked, ["new", "old"]); assert.deepEqual(view(s).lists.P, ["one", "two"]); assert.deepEqual(view(s).extras.F, ["x", "y"]);
  });
  it("bozuk, bilinmeyen sürüm ve aşırı büyük wire verisini reddeder", () => {
    assert.equal(fromWire("{"), null); assert.equal(fromWire('{"v":2}'), null); assert.equal(fromWire(" ".repeat(5 * 1024 * 1024 + 1)), null);
    assert.deepEqual(fromWire(toWire(emptyState("a"))), emptyState("a"));
  });
  it("90 günden eski tombstone kayıtlarını budar", () => {
    const on = likeToggle(emptyState("a"), "x", 1), deleted = likeToggle(on, "x", 2);
    assert.equal("x" in prune(deleted, 2 + 90 * 24 * 60 * 60 * 1000).liked, false);
  });
  it("geride kalan cihazın saati uzak clock değerini geçer", () => {
    const ahead = likeToggle(emptyState("ahead"), "x", 1000), behind = merge(emptyState("behind"), ahead), after = likeToggle(behind, "y", 5);
    assert.ok(after.liked.y.t > ahead.liked.x.t); assert.deepEqual(view(merge(ahead, after)).liked, ["y", "x"]);
  });
  it("klasör playlist içeriği yayımlanır: sıra korunur, ikinci kez eklenmez, öbür cihaza geçer", () => {
    const phone = extrasAddMany(emptyState("phone"), "RapCaviar", ["a", "b", "c"], 100);
    assert.deepEqual(view(phone).extras.RapCaviar, ["a", "b", "c"]);
    assert.equal(extrasAddMany(phone, "RapCaviar", ["a", "b", "c"], 200), phone);
    const pc = merge(emptyState("pc"), phone);
    assert.deepEqual(view(pc).extras.RapCaviar, ["a", "b", "c"]);
    assert.deepEqual(view(extrasAddMany(pc, "RapCaviar", ["c", "d"], 300)).extras.RapCaviar, ["a", "b", "c", "d"]);
  });
});
