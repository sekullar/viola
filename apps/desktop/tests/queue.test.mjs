import test from "node:test";
import assert from "node:assert/strict";
import { insertEntry, moveEntry, nextIndex, removeEntry, shuffleAfterCurrent } from "../src/engine/queue.ts";

const make = (id, next = false) => ({ key: id, track: { id }, next });
const ids = (items) => items.map((item) => item.track.id);

test("ardışık sıradaki eklemeleri eklenme sırasıyla çalar", () => {
  let items = [make("current")];
  items = insertEntry(items, 0, make("a", true), true).items;
  items = insertEntry(items, 0, make("b", true), true).items;
  items = insertEntry(items, 0, make("c", true), true).items;
  assert.deepEqual(ids(items), ["current", "a", "b", "c"]);
});

test("next false kuyruğun sonuna ekler ve boş kuyrukta çalmayı başlatmaz", () => {
  const empty = insertEntry([], 0, make("a"), false);
  assert.deepEqual(ids(empty.items), ["a"]);
  assert.equal(empty.index, 0);
  assert.deepEqual(ids(insertEntry([make("x")], 0, make("b"), false).items), ["x", "b"]);
});

test("shuffle geçerli parçayı başta bırakır, kalanları karıştırır", () => {
  const items = [make("a"), make("b"), make("c"), make("d")];
  assert.deepEqual(ids(shuffleAfterCurrent(items, 1, () => 0)), ["a", "b", "d", "c"]);
});

test("moveItem aktif indeksi öğeyle birlikte korur", () => {
  const items = [make("a"), make("b"), make("c"), make("d")];
  const movedCurrent = moveEntry(items, 1, 1, 3);
  assert.deepEqual(ids(movedCurrent.items), ["a", "c", "d", "b"]);
  assert.equal(movedCurrent.index, 3);
  const movedAround = moveEntry(items, 2, 0, 3);
  assert.deepEqual(ids(movedAround.items), ["b", "c", "d", "a"]);
  assert.equal(movedAround.index, 1);
});

test("removeItem çalan öğe çıkarılınca sonraki indekse geçer", () => {
  const items = [make("a"), make("b"), make("c")];
  const removed = removeEntry(items, 1, 1);
  assert.deepEqual(ids(removed.items), ["a", "c"]);
  assert.equal(removed.index, 1);
  assert.equal(removed.removedCurrent, true);
  assert.equal(removeEntry([make("a")], 0, 0).items.length, 0);
});

test("next/repeat geçişleri", () => {
  assert.equal(nextIndex(0, 3, 0), 1);
  assert.equal(nextIndex(2, 3, 0), -1);
  assert.equal(nextIndex(2, 3, 1), -1);
  assert.equal(nextIndex(2, 3, 2), 0);
});
