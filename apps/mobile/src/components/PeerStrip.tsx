import { useEffect, useRef, useState } from "react";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon } from "@viola/ui";
import {
  handoffFromPeer,
  peerCommand,
  usePeerPresence,
  type PeerPresence,
} from "../player/presence";
import { useTrackMenu } from "./TrackMenu";
import { PeerSheet } from "./PeerSheet";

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
  const color = playing ? "bg-viola-primary" : "bg-viola-muted";
  return (
    <span
      className="flex h-3.5 w-5 shrink-0 items-end justify-center gap-[2px]"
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
  const [sheetOpen, setSheetOpen] = useState(false);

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

  useEffect(() => {
    if (!activePeer) setSheetOpen(false);
  }, [activePeer]);

  // Giriş / çıkış animasyon yaşam döngüsü (kapalıyken yer kaplamaz).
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
        setSheetOpen(false);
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
    <>
    <div
      role="region"
      aria-label="Bilgisayarda çalıyor"
      className={`relative mx-auto mb-2.5 flex h-[50px] w-[92vw] shrink-0 items-center gap-2.5 overflow-hidden rounded-viola-control border-[0.5px] border-viola-primary/35 bg-[linear-gradient(120deg,rgba(158,0,179,0.30),rgba(158,0,179,0.10)_55%,rgba(158,0,179,0.18))] px-3 shadow-[0_6px_22px_rgba(158,0,179,0.22)] ${
        isExiting ? "viola-peer-out" : "viola-peer-in"
      }`}
    >
      <PeerEqBars playing={shown.playing} />

      <button
        type="button"
        aria-label="Oynatıcıyı aç"
        onClick={() => setSheetOpen(true)}
        className="min-w-0 flex-1 text-left"
      >
        <p className="truncate text-[10.5px] font-medium leading-tight text-[#cf9bd8]">
          Bilgisayarda çalıyor
        </p>
        <div className="relative mt-0.5 h-[18px] overflow-hidden">
          {leavingTrack && (
            <p
              aria-hidden
              className="viola-peer-track-out pointer-events-none absolute inset-0 truncate text-[12.5px] font-semibold leading-[18px] text-viola-text"
            >
              <span>{leavingTrack.title}</span>
              {leavingTrack.artist && (
                <span className="font-normal text-[#96949f]"> · {leavingTrack.artist}</span>
              )}
            </p>
          )}
          <p
            key={trackId}
            className={`truncate text-[12.5px] font-semibold leading-[18px] text-viola-text ${
              trackAnimated ? "viola-peer-track-in" : ""
            }`}
          >
            <span>{title}</span>
            {artist && <span className="font-normal text-[#96949f]"> · {artist}</span>}
          </p>
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          aria-label="Önceki şarkı"
          disabled={busyCmd !== null}
          onClick={() => void sendCmd("previous")}
          className="viola-press flex h-8 w-7 items-center justify-center rounded-full text-[#cfced8] disabled:opacity-45"
        >
          <PrevIcon width={14} height={14} />
        </button>

        <button
          type="button"
          aria-label={shown.playing ? "Duraklat" : "Oynat"}
          disabled={busyCmd !== null}
          onClick={() => void sendCmd("toggle")}
          className="viola-press flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.11] text-viola-text disabled:opacity-45"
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
          disabled={busyCmd !== null}
          onClick={() => void sendCmd("next")}
          className="viola-press flex h-8 w-7 items-center justify-center rounded-full text-[#cfced8] disabled:opacity-45"
        >
          <NextIcon width={14} height={14} />
        </button>

        <button
          type="button"
          disabled={!shown.playedLocalKnown || handoffBusy}
          onClick={() => void handleHandoff()}
          className={`viola-press ml-1 h-7 shrink-0 whitespace-nowrap rounded-full px-2.5 text-[11px] font-semibold ${
            shown.playedLocalKnown
              ? "bg-viola-primary text-white disabled:opacity-55"
              : "bg-white/[0.06] text-viola-muted opacity-55"
          }`}
        >
          Burada çal
        </button>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-viola-track/70">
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
    <PeerSheet
      open={sheetOpen && !isExiting}
      peer={activePeer}
      onClose={() => setSheetOpen(false)}
      onHandoff={() => void handleHandoff()}
      handoffBusy={handoffBusy}
      toast={toast}
    />
    </>
  );
}
