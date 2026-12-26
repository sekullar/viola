import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDownIcon, CloseIcon } from "@viola/ui";
import type { LocalTrack } from "../player/native";
import { usePlayer } from "../player/PlayerProvider";
import { TrackArt } from "./TrackArt";

/** Sıradakiler: çalma kuyruğunu gösterir; şarkıya dokununca ona atlar, tutamaçtan sürüklenip sıralanır, çarpı ile kuyruktan çıkar. */
export function QueueSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { getQueue, skipTo, moveInQueue, removeFromQueue, current, onPeer } = usePlayer();
  const [items, setItems] = useState<{ tracks: LocalTrack[]; index: number } | null>(null);

  const load = useCallback(() => {
    getQueue()
      .then(setItems)
      .catch(() => setItems({ tracks: [], index: 0 }));
  }, [getQueue]);

  // Açılınca ve çalan şarkı değişince yenilenir.
  useEffect(() => {
    if (open) load();
  }, [open, load, current?.id]);

  // Sürükle-bırak: tutamaç basılı tutulup kaydırılır; satır yüksekliği sabit ölçülür, bırakınca moveInQueue çağrılır.
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number } | null>(null);
  const dragRef = useRef<{ from: number; y0: number; rowH: number; min: number; max: number } | null>(null);

  if (!open) return null;

  const mutate = (p: Promise<void>) => void p.then(load).catch(load);

  return (
    <div className="viola-panel-in fixed inset-0 z-[70] flex flex-col bg-viola-bg">
      <header className="flex items-center gap-2 px-4 pb-3 pt-[calc(var(--viola-safe-top)+1rem)]">
        <button aria-label="Kapat" onClick={onClose} className="viola-press -ml-1 p-2 text-viola-muted">
          <ChevronDownIcon width={28} height={28} />
        </button>
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight">Sıradakiler</h2>
          {onPeer && <p className="text-xs text-[#cf7bdc]">Bilgisayarda</p>}
        </div>
        {items && <span className="ml-auto pr-2 text-sm text-viola-dim">{Math.max(0, items.tracks.length - items.index)} şarkı</span>}
      </header>

      <ul className="min-h-0 flex-1 overflow-y-auto px-4 pb-[calc(var(--viola-safe-bottom)+1.5rem)]">
        {items && items.tracks.length - items.index <= 0 && <li className="py-10 text-center text-sm text-viola-muted">Kuyruk boş.</li>}
        {items?.tracks.map((t, i) => {
          // Çalıp bitenler gösterilmez; gerçek dizin korunur ki atlama/taşıma doğru şarkıya gitsin.
          if (i < items.index) return null;
          const active = i === items.index;
                  const isDrag = drag?.from === i;
          let shiftY = 0;
          if (drag && !isDrag) {
            const rowH = dragRef.current?.rowH ?? 0;
            if (drag.from < drag.to && i > drag.from && i <= drag.to) shiftY = -rowH;
            else if (drag.from > drag.to && i < drag.from && i >= drag.to) shiftY = rowH;
          }
          return (
            <li
              key={`${t.id}:${i}`}
              data-row
              className="flex items-center gap-1"
              style={{
                transform: isDrag ? `translateY(${drag.dy}px) scale(1.02)` : shiftY ? `translateY(${shiftY}px)` : undefined,
                transition: isDrag ? "none" : "transform 180ms ease",
                position: "relative",
                zIndex: isDrag ? 5 : 0,
                background: isDrag ? "var(--viola-bg, #000)" : undefined,
                boxShadow: isDrag ? "0 8px 24px rgba(0,0,0,.5)" : undefined,
              }}
            >
              <button
                onClick={() => skipTo(i)}
                className="viola-press flex min-w-0 flex-1 items-center gap-3 rounded-viola-card py-2 text-left"
              >
                <TrackArt uri={t.uri} className="h-11 w-11" />
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-[15px] font-semibold ${active ? "text-viola-primary" : ""}`}>{t.title}</p>
                  <p className="truncate text-xs text-viola-muted">{t.artist}</p>
                </div>
              </button>
              {/* Bilgisayarın kuyruğu buradan yalnız atlanarak gezilir; düzenleme o cihazda yapılır. */}
              {!onPeer && <div
                aria-label="Sırayı değiştirmek için sürükle"
                role="button"
                className="flex h-10 w-9 shrink-0 touch-none items-center justify-center text-viola-muted"
                onPointerDown={(e) => {
                  if (i <= items.index) return; // çalan şarkı sabit
                  const li = (e.currentTarget as HTMLElement).closest("[data-row]") as HTMLElement;
                  const rowH = li.getBoundingClientRect().height;
                  dragRef.current = { from: i, y0: e.clientY, rowH, min: items.index + 1 - i, max: items.tracks.length - 1 - i };
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  setDrag({ from: i, to: i, dy: 0 });
                }}
                onPointerMove={(e) => {
                  const d = dragRef.current;
                  if (!d) return;
                  const steps = Math.max(d.min, Math.min(d.max, Math.round((e.clientY - d.y0) / d.rowH)));
                  setDrag({ from: d.from, to: d.from + steps, dy: Math.max(d.min * d.rowH, Math.min(d.max * d.rowH, e.clientY - d.y0)) });
                }}
                onPointerUp={() => {
                  const d = dragRef.current;
                  dragRef.current = null;
                  const cur = drag;
                  setDrag(null);
                  if (d && cur && cur.to !== cur.from) mutate(moveInQueue(cur.from, cur.to));
                }}
                onPointerCancel={() => {
                  dragRef.current = null;
                  setDrag(null);
                }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" />
                  <circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" />
                  <circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" />
                </svg>
              </div>}
              {!onPeer && <button
                aria-label="Kuyruktan çıkar"
                disabled={active}
                onClick={() => mutate(removeFromQueue(i))}
                className="viola-press p-2 text-viola-muted disabled:opacity-25"
              >
                <CloseIcon width={18} height={18} />
              </button>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
