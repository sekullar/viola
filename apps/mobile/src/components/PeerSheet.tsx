import { useEffect, useRef, useState } from "react";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon, SeekBar } from "@viola/ui";
import { formatTime } from "../player/PlayerProvider";
import { peerCommand, usePeerLink, type PeerPresence } from "../player/presence";

type ActivePeer = NonNullable<PeerPresence>;
const EXIT_MS = 240;

/** Karşı cihazdaki (bilgisayar) çalma anındaki konum: son bildirilen konum + geçen süre. */
function positionNow(peer: ActivePeer, nowMs: number): number {
  const elapsed = peer.playing && peer.receivedAt > 0 ? Math.max(0, nowMs - peer.receivedAt) : 0;
  const pos = Math.max(0, peer.positionMs) + elapsed;
  return peer.durationMs > 0 ? Math.min(peer.durationMs, pos) : pos;
}

type Props = {
  open: boolean;
  peer: ActivePeer | null;
  onClose: () => void;
  onHandoff: () => void;
  handoffBusy: boolean;
  toast: (msg: string) => void;
};

/** Bilgisayarda çalanı yönetmek için alttan açılan oynatıcı: şarkı, ilerleme (sarılabilir), önceki/oynat/sonraki, "Burada çal". */
export function PeerSheet({ open, peer, onClose, onHandoff, handoffBusy, toast }: Props) {
  const link = usePeerLink();
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [scrub, setScrub] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const last = useRef<ActivePeer | null>(peer);
  if (peer) last.current = peer;
  const shown = peer ?? last.current;

  useEffect(() => {
    if (open) {
      setClosing(false);
      setMounted(true);
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const t = setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, EXIT_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!mounted || !peer?.playing) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [mounted, peer?.playing, peer?.receivedAt]);

  if (!mounted || !shown) return null;

  const dur = shown.durationMs;
  const pos = positionNow(shown, nowMs);
  const fraction = dur > 0 ? pos / dur : 0;
  const shownMs = scrub !== null && dur > 0 ? scrub * dur : pos;

  const run = async (fn: () => Promise<boolean>) => {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await fn())) toast("Komut gönderilemedi");
    } catch {
      toast("Komut gönderilemedi");
    } finally {
      setBusy(false);
    }
  };

  const via = link?.via === "tailscale" ? "Uzaktan" : "Yerel ağ";

  return (
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label="Bilgisayarda çalıyor">
      <div
        className={`absolute inset-0 bg-black/60 ${closing ? "viola-peer-backdrop-out" : "viola-peer-backdrop-in"}`}
        onClick={onClose}
      />
      <div
        className={`absolute inset-x-0 bottom-0 rounded-t-[28px] border-t-[0.5px] border-viola-primary/40 bg-[linear-gradient(180deg,#2a0a31_0%,#140a17_46%,#0a0a0a_100%)] px-6 pb-8 pt-3 shadow-[0_-12px_40px_rgba(158,0,179,0.25)] ${
          closing ? "viola-peer-sheet-out" : "viola-peer-sheet-in"
        }`}
      >
        <button type="button" aria-label="Kapat" onClick={onClose} className="mx-auto mb-5 block h-6 w-16">
          <span className="mx-auto block h-1 w-10 rounded-full bg-white/25" />
        </button>

        <div className="flex items-center gap-2 text-[12px] font-medium text-[#cf9bd8]">
          <span className="flex h-3.5 w-5 items-end justify-center gap-[2px]" aria-hidden>
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                data-bar={i}
                data-playing={shown.playing ? "true" : "false"}
                className={`viola-peer-eq-bar h-full w-[2.5px] rounded-full ${shown.playing ? "bg-viola-primary" : "bg-viola-muted"}`}
              />
            ))}
          </span>
          <span>Bilgisayarda çalıyor</span>
          <span className="ml-auto rounded-full bg-white/[0.08] px-2 py-0.5 text-[10.5px] text-[#d9d6e0]">{via}</span>
        </div>

        <h2 className="mt-5 line-clamp-2 text-[22px] font-bold leading-tight text-viola-text">
          {shown.title || "Bilinmeyen şarkı"}
        </h2>
        {shown.artist && <p className="mt-1 truncate text-[15px] text-[#b6b3c0]">{shown.artist}</p>}

        <div className="mt-7">
          <SeekBar
            value={fraction}
            valueText={`${formatTime(shownMs)} / ${formatTime(dur)}`}
            onScrub={setScrub}
            onSeek={(f) => {
              if (dur <= 0) return;
              void run(() => peerCommand("seek", Math.round(f * dur)));
            }}
          />
          <div className="mt-3 flex justify-between text-[11.5px] tabular-nums text-[#96949f]">
            <span>{formatTime(shownMs)}</span>
            <span>{dur > 0 ? formatTime(dur) : ""}</span>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-center gap-7">
          <button
            type="button"
            aria-label="Önceki şarkı"
            disabled={busy}
            onClick={() => void run(() => peerCommand("previous"))}
            className="viola-press flex h-12 w-12 items-center justify-center rounded-full text-viola-text disabled:opacity-45"
          >
            <PrevIcon width={24} height={24} />
          </button>
          <button
            type="button"
            aria-label={shown.playing ? "Duraklat" : "Oynat"}
            disabled={busy}
            onClick={() => void run(() => peerCommand("toggle"))}
            className="viola-press flex h-16 w-16 items-center justify-center rounded-full bg-viola-primary text-white shadow-[0_8px_24px_rgba(158,0,179,0.45)] disabled:opacity-60"
          >
            {shown.playing ? <PauseIcon width={26} height={26} /> : <PlayIcon width={28} height={28} />}
          </button>
          <button
            type="button"
            aria-label="Sonraki şarkı"
            disabled={busy}
            onClick={() => void run(() => peerCommand("next"))}
            className="viola-press flex h-12 w-12 items-center justify-center rounded-full text-viola-text disabled:opacity-45"
          >
            <NextIcon width={24} height={24} />
          </button>
        </div>

        <button
          type="button"
          disabled={!shown.playedLocalKnown || handoffBusy}
          onClick={onHandoff}
          className={`viola-press mt-7 h-11 w-full rounded-full text-[14px] font-semibold ${
            shown.playedLocalKnown ? "bg-white/[0.12] text-viola-text disabled:opacity-55" : "bg-white/[0.05] text-viola-muted"
          }`}
        >
          {shown.playedLocalKnown ? "Telefonda çal" : "Bu şarkı telefonda yok"}
        </button>
      </div>
    </div>
  );
}
