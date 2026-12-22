/** Saf kuyruk işlemleri; girişler her ekleme için ayrı anahtara sahiptir. */
export type QueueEntry<T> = { key: string; track: T; next: boolean };

export function insertEntry<T>(items: QueueEntry<T>[], index: number, entry: QueueEntry<T>, next: boolean) {
  if (items.length === 0) return { items: [entry], index: 0 };
  if (!next) return { items: [...items, entry], index };
  let at = Math.min(items.length, Math.max(0, index + 1));
  while (at < items.length && items[at].next) at++;
  const out = [...items];
  out.splice(at, 0, entry);
  return { items: out, index };
}

export function moveEntry<T>(items: QueueEntry<T>[], index: number, from: number, to: number) {
  if (from < 0 || to < 0 || from >= items.length || to >= items.length || from === to) return { items, index };
  const out = [...items];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  const nextIndex = index === from ? to : from < index && to >= index ? index - 1 : from > index && to <= index ? index + 1 : index;
  return { items: out, index: nextIndex };
}

export function removeEntry<T>(items: QueueEntry<T>[], index: number, at: number) {
  if (at < 0 || at >= items.length) return { items, index, removedCurrent: false };
  const out = [...items];
  out.splice(at, 1);
  const removedCurrent = at === index;
  return { items: out, index: out.length === 0 ? 0 : at < index ? index - 1 : Math.min(index, out.length - 1), removedCurrent };
}

export function shuffleAfterCurrent<T>(items: QueueEntry<T>[], index: number, random: () => number = Math.random) {
  if (items.length < 2 || index < 0 || index >= items.length) return [...items];
  const out = [...items.slice(0, index + 1), ...items.slice(index + 1)];
  for (let i = out.length - 1; i > index + 1; i--) {
    const j = index + 1 + Math.floor(random() * (i - index));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function nextIndex(index: number, length: number, repeat: 0 | 1 | 2) {
  if (index + 1 < length) return index + 1;
  return repeat === 2 && length > 0 ? 0 : -1;
}
