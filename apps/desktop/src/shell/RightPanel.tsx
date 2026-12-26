import { useCallback, useEffect, useRef, useState } from "react";
import { CloseIcon } from "@viola/ui";
import type { LocalTrack } from "../../../mobile/src/player/native";
import { usePlayer } from "../../../mobile/src/player/PlayerProvider";
import { TrackArt } from "../../../mobile/src/components/TrackArt";
import { Visualizer } from "../../../mobile/src/components/Visualizer";
import { EqBars } from "./components/EqBars";
import { DesktopLyricsView } from "./components/DesktopLyricsView";
import type { RightPanelTab } from "./types";

type Props = {
  open: boolean;
  tab: RightPanelTab;
  onTabChange: (tab: RightPanelTab) => void;
  onClose: () => void;
  suspendVisualizer?: boolean;
};

type DragState = { from: number; to: number; dy: number };
type DragSession = {
  from: number;
  to: number;
  y0: number;
  rowH: number;
  min: number;
  max: number;
};

function reorderArray<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const copy = [...list];
  const [moved] = copy.splice(from, 1);
  copy.splice(to, 0, moved);
  return copy;
}

function QueueTab() {
  const { getQueue, skipTo, moveInQueue, removeFromQueue, current, mediaId, playing, onPeer } = usePlayer();
  const [items, setItems] = useState<{ tracks: LocalTrack[]; index: number } | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const load = useCallback(() => {
    getQueue()
      .then(setItems)
      .catch(() => setItems({ tracks: [], index: 0 }));
  }, [getQueue]);

  useEffect(() => {
    load();
  }, [load, current?.id, mediaId]);

  const mutate = useCallback(
    (p: Promise<void>) => {
      void p.then(load).catch(load);
    },
    [load],
  );

  const commitMove = useCallback(
    (from: number, to: number, refocus?: "row" | "handle") => {
      if (from === to) return;
      setItems((prev) =>
        prev ? { ...prev, tracks: reorderArray(prev.tracks, from, to) } : prev,
      );
      mutate(moveInQueue(from, to));
      if (refocus) {
        requestAnimationFrame(() => {
          const sel =
            refocus === "handle"
              ? `[data-queue-index="${to}"] [data-queue-handle]`
              : `[data-queue-index="${to}"] [data-queue-play]`;
          const el = listRef.current?.querySelector<HTMLElement>(sel);
          el?.focus();
        });
      }
    },
    [moveInQueue, mutate],
  );

  if (!items) {
    return (
      <div className="flex h-full items-center justify-center text-[13px] text-[#72717b]">
        Yükleniyor…
      </div>
    );
  }

  const currentTrack = items.tracks[items.index];
  const upcoming = items.tracks
    .map((track, originalIndex) => ({ track, originalIndex }))
    .filter(({ originalIndex }) => originalIndex > items.index);

  if (!currentTrack && upcoming.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-[13px] text-[#72717b]">
        Kuyruk boş
      </div>
    );
  }

  return (
    <div className="viola-scroll flex h-full flex-col overflow-y-auto px-3 pb-4 pt-3">
      {currentTrack && (
        <div className="mb-4 flex items-center gap-3 rounded-lg bg-white/[0.05] p-2">
          <TrackArt uri={currentTrack.uri} className="h-10 w-10 rounded-md" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold text-[#e082f0]">{currentTrack.title}</p>
            <p className="truncate text-[12px] text-[#96949f]">{currentTrack.artist}</p>
          </div>
          <EqBars playing={playing} className="mr-1 shrink-0" />
        </div>
      )}

      <section className="flex flex-1 flex-col">
        <div className="mb-1.5 flex items-center justify-between px-2">
          <h3 className="text-[11.5px] font-semibold text-[#72717b]">{onPeer ? "Telefonda sıradakiler" : "Sıradakiler"}</h3>
          {upcoming.length > 0 && (
            <span className="viola-tabular text-[11px] text-[#6a6973]">{upcoming.length}</span>
          )}
        </div>

        {upcoming.length === 0 ? (
          <p className="px-2 py-4 text-[12.5px] text-[#72717b]">Sıradaki şarkı yok</p>
        ) : (
          <ul ref={listRef} className="flex flex-col">
            {upcoming.map(({ track, originalIndex }) => {
              const isDrag = drag?.from === originalIndex;
              let shiftY = 0;
              if (drag && !isDrag) {
                const rowH = dragRef.current?.rowH ?? 0;
                if (drag.from < drag.to && originalIndex > drag.from && originalIndex <= drag.to) {
                  shiftY = -rowH;
                } else if (
                  drag.from > drag.to &&
                  originalIndex < drag.from &&
                  originalIndex >= drag.to
                ) {
                  shiftY = rowH;
                }
              }

              const handleKeyDown = (e: React.KeyboardEvent<HTMLLIElement>) => {
                if (onPeer || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                const delta = e.key === "ArrowUp" ? -1 : 1;
                const target = originalIndex + delta;
                if (target <= items.index || target >= items.tracks.length) return;
                e.preventDefault();
                e.stopPropagation();
                const onHandle =
                  e.target instanceof HTMLElement && e.target.hasAttribute("data-queue-handle");
                commitMove(originalIndex, target, onHandle ? "handle" : "row");
              };

              return (
                <li
                  key={`${track.id}:${originalIndex}`}
                  data-queue-row
                  data-queue-index={originalIndex}
                  onKeyDown={handleKeyDown}
                  className="group flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-white/[0.04]"
                  style={{
                    transform: isDrag
                      ? `translateY(${drag.dy}px) scale(1.015)`
                      : shiftY
                        ? `translateY(${shiftY}px)`
                        : undefined,
                    transition: isDrag ? "none" : "transform 180ms ease, background-color 150ms ease",
                    position: "relative",
                    zIndex: isDrag ? 10 : 0,
                    backgroundColor: isDrag ? "#17171b" : undefined,
                    boxShadow: isDrag ? "0 10px 28px rgba(0, 0, 0, 0.55)" : undefined,
                  }}
                >
                  <button
                    type="button"
                    data-queue-play
                    onClick={() => skipTo(originalIndex)}
                    className="viola-press flex min-w-0 flex-1 items-center gap-2.5 py-0.5 text-left"
                  >
                    <TrackArt uri={track.uri} className="h-9 w-9 rounded-md" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-viola-text">
                        {track.title}
                      </p>
                      <p className="truncate text-[11.5px] text-[#8c8a96]">{track.artist}</p>
                    </div>
                  </button>

                  {/* Telefonun kuyruğu buradan yalnız atlanarak gezilir; düzenleme telefonda yapılır. */}
                  {!onPeer && <div className="flex shrink-0 items-center">
                    <div
                      data-queue-handle
                      role="button"
                      tabIndex={0}
                      aria-label="Sırayı değiştirmek için sürükle"
                      title="Sırayı değiştir"
                      className="flex h-7 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-[#6b6a75] opacity-60 transition-opacity hover:bg-white/[0.06] hover:text-viola-text group-hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing"
                      onPointerDown={(e) => {
                        if (e.pointerType === "mouse" && e.button !== 0) return;
                        if (originalIndex <= items.index) return;
                        e.preventDefault();
                        const li = (e.currentTarget as HTMLElement).closest(
                          "[data-queue-row]",
                        ) as HTMLElement | null;
                        const rowH = li?.getBoundingClientRect().height || 48;
                        dragRef.current = {
                          from: originalIndex,
                          to: originalIndex,
                          y0: e.clientY,
                          rowH,
                          min: items.index + 1 - originalIndex,
                          max: items.tracks.length - 1 - originalIndex,
                        };
                        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                        setDrag({ from: originalIndex, to: originalIndex, dy: 0 });
                      }}
                      onPointerMove={(e) => {
                        const d = dragRef.current;
                        if (!d) return;
                        const rawDy = e.clientY - d.y0;
                        const steps = Math.max(d.min, Math.min(d.max, Math.round(rawDy / d.rowH)));
                        const clampedDy = Math.max(
                          d.min * d.rowH,
                          Math.min(d.max * d.rowH, rawDy),
                        );
                        d.to = d.from + steps;
                        setDrag({ from: d.from, to: d.to, dy: clampedDy });
                      }}
                      onPointerUp={() => {
                        const d = dragRef.current;
                        dragRef.current = null;
                        setDrag(null);
                        if (d && d.to !== d.from) commitMove(d.from, d.to);
                      }}
                      onPointerCancel={() => {
                        dragRef.current = null;
                        setDrag(null);
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                        <circle cx="9" cy="6" r="1.7" />
                        <circle cx="15" cy="6" r="1.7" />
                        <circle cx="9" cy="12" r="1.7" />
                        <circle cx="15" cy="12" r="1.7" />
                        <circle cx="9" cy="18" r="1.7" />
                        <circle cx="15" cy="18" r="1.7" />
                      </svg>
                    </div>

                    <button
                      type="button"
                      aria-label="Kuyruktan çıkar"
                      onClick={() => mutate(removeFromQueue(originalIndex))}
                      className="viola-press flex h-7 w-7 items-center justify-center rounded-md text-[#8c8a96] opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-red-300 group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <CloseIcon width={14} height={14} />
                    </button>
                  </div>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function VisualizerTab({ suspended }: { suspended: boolean }) {
  const { now, tint } = usePlayer();

  return (
    <div className="relative h-full w-full bg-[#09090b]">
      {!suspended && <Visualizer tint={tint} free={false} />}
      {!now && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-[#72717b]">
          Çalan şarkı yok
        </div>
      )}
    </div>
  );
}

const TABS: { id: RightPanelTab; label: string }[] = [
  { id: "queue", label: "Kuyruk" },
  { id: "lyrics", label: "Sözler" },
  { id: "visualizer", label: "Görsel" },
];

export function RightPanel({ open, tab, onTabChange, onClose, suspendVisualizer = false }: Props) {
  const { now, durationMs } = usePlayer();

  if (!open) return null;

  return (
    <>
      <button
        type="button"
        aria-label="Paneli kapat"
        onClick={onClose}
        className="fixed inset-x-0 bottom-[84px] top-[var(--viola-titlebar-h,0px)] z-20 bg-black/50 min-[1180px]:hidden"
      />

      <aside
        aria-label="Oynatma yan paneli"
        className="viola-drawer-in fixed bottom-[84px] right-0 top-[var(--viola-titlebar-h,0px)] z-30 flex w-[328px] max-w-[85vw] flex-col border-l border-white/[0.07] bg-[#0d0d10] shadow-2xl shadow-black/70 min-[1180px]:static min-[1180px]:z-auto min-[1180px]:h-full min-[1180px]:w-[328px] min-[1180px]:shrink-0 min-[1180px]:shadow-none 2xl:w-[356px]"
      >
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] px-3">
          <div role="tablist" aria-label="Yan panel sekmeleri" className="flex h-full items-stretch gap-1">
            {TABS.map(({ id, label }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(id)}
                  className={`relative px-2.5 text-[12.5px] font-medium transition-colors ${
                    active ? "text-viola-text" : "text-[#7e7d87] hover:text-[#c7c5cf]"
                  }`}
                >
                  {label}
                  {active && (
                    <span
                      aria-hidden
                      className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-viola-primary"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-label="Sağ paneli kapat"
            onClick={onClose}
            className="viola-press flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8c8a96] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
          >
            <CloseIcon width={15} height={15} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-hidden">
          {tab === "queue" && <QueueTab />}
          {tab === "lyrics" &&
            (now ? (
              <DesktopLyricsView title={now.title} artist={now.artist} durationMs={durationMs} />
            ) : (
              <div className="flex h-full items-center justify-center px-6 text-center text-[13px] text-[#72717b]">
                Çalan şarkı yok
              </div>
            ))}
          {tab === "visualizer" && <VisualizerTab suspended={suspendVisualizer} />}
        </div>
      </aside>
    </>
  );
}
