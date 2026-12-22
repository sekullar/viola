import { useEffect, useMemo, useRef } from "react";
import { useLyrics } from "../../../../mobile/src/player/lyrics";
import { usePlayer, usePlayerPosition } from "../../../../mobile/src/player/PlayerProvider";

type Props = {
  title: string;
  artist: string;
  durationMs: number;
  large?: boolean;
};

export function DesktopLyricsView({ title, artist, durationMs, large = false }: Props) {
  const lyrics = useLyrics(title, artist, durationMs);
  const pos = usePlayerPosition();
  const { seek } = usePlayer();
  const boxRef = useRef<HTMLDivElement>(null);

  const synced = lyrics !== "loading" && lyrics !== "none" ? lyrics.synced : null;

  const active = useMemo(() => {
    if (!synced) return -1;
    let lo = 0;
    let hi = synced.length - 1;
    let res = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (synced[mid].t <= pos + 250) {
        res = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return res;
  }, [synced, pos]);

  useEffect(() => {
    const el = boxRef.current?.querySelector<HTMLElement>(`[data-lyric-i="${active}"]`);
    if (el && boxRef.current) {
      const top = el.offsetTop - boxRef.current.clientHeight / 2 + el.clientHeight / 2;
      boxRef.current.scrollTo({ top, behavior: "smooth" });
    }
  }, [active]);

  if (lyrics === "loading") {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-[13px] text-[#72717b]">
        Yükleniyor…
      </div>
    );
  }

  if (lyrics === "none") {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-[13px] text-[#72717b]">
        Söz bulunamadı
      </div>
    );
  }

  if (lyrics.synced) {
    return (
      <div
        ref={boxRef}
        className="viola-scroll relative h-full overflow-y-auto px-5"
        style={{
          maskImage: "linear-gradient(to bottom, transparent 0%, #000 12%, #000 88%, transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(to bottom, transparent 0%, #000 12%, #000 88%, transparent 100%)",
        }}
      >
        <div className="h-[34%] shrink-0" />
        <div className="flex flex-col gap-2">
          {lyrics.synced.map((line, i) => {
            const isCurrent = i === active;
            const isPast = i < active;
            const canSeek = durationMs > 0 && line.t >= 0 && line.t <= durationMs;
            return (
              <button
                key={`${i}:${line.t}`}
                type="button"
                data-lyric-i={i}
                disabled={!canSeek}
                onClick={() => canSeek && seek(line.t / durationMs)}
                className={`w-full rounded-lg px-3 py-1.5 text-left font-display font-bold leading-snug transition-all duration-300 ${
                  large ? "text-[24px] lg:text-[28px]" : "text-[16px]"
                } ${canSeek ? "cursor-pointer hover:bg-white/[0.04]" : "cursor-default"}`}
                style={{
                  color: isCurrent ? "#f2f2f0" : isPast ? "rgba(242,242,240,0.32)" : "rgba(242,242,240,0.5)",
                  transform: isCurrent ? "translateX(4px)" : "none",
                }}
              >
                {line.text || "♪"}
              </button>
            );
          })}
        </div>
        <div className="h-[38%] shrink-0" />
      </div>
    );
  }

  return (
    <div ref={boxRef} className="viola-scroll h-full overflow-y-auto px-6 py-6" data-selectable>
      <p
        className={`whitespace-pre-line font-medium leading-relaxed text-[#dad8e0] ${
          large ? "text-[17px]" : "text-[14px]"
        }`}
      >
        {lyrics.plain}
      </p>
    </div>
  );
}
