import { useEffect, useRef, useState } from "react";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon } from "@viola/ui";
import {
  handoffFromPeer,
  peerCommand,
  usePeerPresence,
  type PeerPresence,
} from "../../presence-desktop";
import { useTrackMenu } from "../../../../mobile/src/components/TrackMenu";

type ActivePeer = NonNullable<PeerPresence>;
type TrackSnapshot = { id: string; title: string; artist: string };

const EXIT_MS = 220;
const TRACK_CROSSFADE_MS = 210;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function computeProgress(peer: ActivePeer, nowMs: number): number {
  if (!peer.durationMs || peer.durationMs <= 0) return 0;
  const elapsed = peer.playing && peer.receivedAt > 0 ? Math.max(0, nowMs - peer.receivedAt) : 0;
  const pos = Math.min(peer.durationMs, Math.max(0, peer.positionMs) + elapsed);
  return Math.max(0, Math.min(1, pos / peer.durationMs));
}

function PeerEqBars({ playing }: { playing: boolean }) {
  const color = playing ? "bg-viola-primary" : "bg-[#6b6a75]";
  return (
    <span
      className="flex h-4 w-6 shrink-0 items-end justify-center gap-[2.5px]"
      aria-hidden
    >
      {[0, 1, 2, 3].map((i) => (
        <span
          key={i}
          data-bar={i}
          data-playing={playing ? "true" : "false"}
          className={`viola-peer-eq-bar h-full w-[2.5px] rounded-full ${color}`}
        />
      ))}
    </span>
  );
}

export function PeerStrip() {
  const peer = usePeerPresence();
  const { toast } = useTrackMenu();

  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const [phase, setPhase] = useState<"hidden" | "enter" | "exit">("hidden");
  const [snapshot, setSnapshot] = useState<ActivePeer | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busyCmd, setBusyCmd] = useState<string | null>(null);
  const [handoffBusy, setHandoffBusy] = useState(false);

  const [leavingTrack, setLeavingTrack] = useState<TrackSnapshot | null>(null);
  const [trackAnimated, setTrackAnimated] = useState(false);
  const lastTrackRef = useRef<TrackSnapshot | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const trackTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Handoff sonrası karşı cihaz durakladığında şerit kapalı kalsın; tekrar çalmaya başlarsa geri gelsin.
  useEffect(() => {
    if (dismissedAt === null) return;
    if (!peer || peer.idle) {
      setDismissedAt(null);
      return;
    }
    if (peer.playing && peer.receivedAt > dismissedAt + 500) {
      setDismissedAt(null);
    }
  }, [peer, dismissedAt]);

  const activePeer: ActivePeer | null =
    peer && !peer.idle && dismissedAt === null ? peer : null;

  // Giriş / çıkış animasyon yaşam döngüsü (kapalıyken DOM'dan tamamen kalkar).
  useEffect(() => {
    clearTimeout(exitTimerRef.current);
    if (activePeer) {
      setSnapshot(activePeer);
      setPhase("enter");
      return;
    }
    setPhase((prev) => {
      if (prev === "hidden") return "hidden";
      if (prefersReducedMotion()) {
        setSnapshot(null);
        return "hidden";
      }
      exitTimerRef.current = setTimeout(() => {
        setPhase("hidden");
        setSnapshot(null);
      }, EXIT_MS);
      return "exit";
    });
  }, [activePeer]);

  useEffect(() => {
    return () => {
      clearTimeout(exitTimerRef.current);
      clearTimeout(trackTimerRef.current);
    };
  }, []);

  // İstemci tarafında ilerleme çubuğu güncellemesi (250 ms).
  useEffect(() => {
    if (!activePeer) return;
    setNowMs(Date.now());
    if (!activePeer.playing || activePeer.durationMs <= 0) return;
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, [activePeer]);

  const shown = activePeer ?? snapshot;
  const trackId = shown ? shown.trackKey || `${shown.title}\u0001${shown.artist}` : "";

  // Şarkı değişiminde başlık çapraz geçişi.
  useEffect(() => {
    if (phase === "hidden" || !shown) {
      lastTrackRef.current = null;
      setLeavingTrack(null);
      setTrackAnimated(false);
      return;
    }
    if (phase !== "enter") return;
    const next: TrackSnapshot = {
      id: trackId,
      title: shown.title || "Bilinmeyen şarkı",
      artist: shown.artist || "",
    };
    const prev = lastTrackRef.current;
    if (prev && prev.id !== next.id) {
      clearTimeout(trackTimerRef.current);
      setLeavingTrack(prev);
      setTrackAnimated(true);
      trackTimerRef.current = setTimeout(() => setLeavingTrack(null), TRACK_CROSSFADE_MS);
    }
    lastTrackRef.current = next;
  }, [phase, trackId, shown?.title, shown?.artist]);

  if (phase === "hidden" || !shown) return null;

  const progress = computeProgress(shown, nowMs);
  const title = shown.title || "Bilinmeyen şarkı";
  const artist = shown.artist || "";
  const isExiting = phase === "exit";

  const sendCmd = async (action: "previous" | "toggle" | "next") => {
    if (busyCmd || isExiting) return;
    setBusyCmd(action);
    try {
      const ok = await peerCommand(action);
      if (!ok) toast("Komut gönderilemedi");
    } catch {
      toast("Komut gönderilemedi");
    } finally {
      setBusyCmd(null);
    }
  };

  const handleHandoff = async () => {
    if (handoffBusy || isExiting || !shown.playedLocalKnown) return;
    setHandoffBusy(true);
    try {
      const res = await handoffFromPeer();
      if (res.ok) {
        setDismissedAt(Date.now());
      } else if (res.error === "notfound") {
        toast("Bu şarkı burada yok");
      } else {
        toast("Devam ettirilemedi");
      }
    } catch {
      toast("Devam ettirilemedi");
    } finally {
      setHandoffBusy(false);
    }
  };

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-4">
      <div
        role="region"
        aria-label="Telefonda çalıyor"
        className={`pointer-events-auto relative flex w-full max-w-[560px] items-center gap-3 overflow-hidden rounded-2xl border border-white/[0.09] bg-[#17171c] px-3.5 py-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.55)] ${
          isExiting ? "viola-peer-out" : "viola-peer-in"
        }`}
      >
        <PeerEqBars playing={shown.playing} />

        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-medium leading-tight text-[#8c8a96]">
            Telefonda çalıyor
          </p>
          <div className="relative mt-0.5 h-[19px] overflow-hidden">
            {leavingTrack && (
              <p
                aria-hidden
                className="viola-peer-track-out pointer-events-none absolute inset-0 truncate text-[13px] font-medium leading-[19px] text-viola-text"
              >
                <span>{leavingTrack.title}</span>
                {leavingTrack.artist && (
                  <span className="font-normal text-[#96949f]"> · {leavingTrack.artist}</span>
                )}
              </p>
            )}
            <p
              key={trackId}
              className={`truncate text-[13px] font-medium leading-[19px] text-viola-text ${
                trackAnimated ? "viola-peer-track-in" : ""
              }`}
            >
              <span>{title}</span>
              {artist && <span className="font-normal text-[#96949f]"> · {artist}</span>}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Önceki şarkı"
            title="Önceki"
            disabled={busyCmd !== null}
            onClick={() => void sendCmd("previous")}
            className="viola-press flex h-7 w-7 items-center justify-center rounded-full text-[#cfced8] transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-45"
          >
            <PrevIcon width={14} height={14} />
          </button>

          <button
            type="button"
            aria-label={shown.playing ? "Duraklat" : "Oynat"}
            title={shown.playing ? "Duraklat" : "Oynat"}
            disabled={busyCmd !== null}
            onClick={() => void sendCmd("toggle")}
            className="viola-press flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.11] text-viola-text transition-colors hover:bg-white/[0.18] disabled:opacity-45"
          >
            {shown.playing ? (
              <PauseIcon width={13} height={13} />
            ) : (
              <PlayIcon width={14} height={14} />
            )}
          </button>

          <button
            type="button"
            aria-label="Sonraki şarkı"
            title="Sonraki"
            disabled={busyCmd !== null}
            onClick={() => void sendCmd("next")}
            className="viola-press flex h-7 w-7 items-center justify-center rounded-full text-[#cfced8] transition-colors hover:bg-white/[0.08] hover:text-white disabled:opacity-45"
          >
            <NextIcon width={14} height={14} />
          </button>

          <span className="mx-1 h-4 w-px bg-white/[0.09]" aria-hidden />

          <button
            type="button"
            disabled={!shown.playedLocalKnown || handoffBusy}
            title={shown.playedLocalKnown ? "Burada devam et" : "Bu şarkı burada yok"}
            onClick={() => void handleHandoff()}
            className={`viola-press h-7 shrink-0 whitespace-nowrap rounded-full px-3 text-[12px] font-medium transition-opacity ${
              shown.playedLocalKnown
                ? "bg-viola-primary text-white hover:opacity-95 disabled:opacity-55"
                : "cursor-not-allowed bg-white/[0.05] text-[#6b6a75]"
            }`}
          >
            Burada çal
          </button>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/[0.06]">
          <div
            key={trackId}
            className={`h-full w-full origin-left ${
              shown.playing ? "bg-viola-primary" : "bg-viola-primary/45"
            }`}
            style={{
              transform: `scaleX(${progress})`,
              transition: "transform 250ms linear",
            }}
          />
        </div>
      </div>
    </div>
  );
}
