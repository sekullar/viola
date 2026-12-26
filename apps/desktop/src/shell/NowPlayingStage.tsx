import { useState } from "react";
import {
  BoltIcon,
  CloseIcon,
  GaugeIcon,
  HeartIcon,
  HeartOutlineIcon,
  ListIcon,
  MoonIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  RepeatIcon,
  RepeatOneIcon,
  SeekBar,
  ShuffleIcon,
} from "@viola/ui";
import { formatTime, usePlayer, usePlayerPosition } from "../../../mobile/src/player/PlayerProvider";
import { Visualizer } from "../../../mobile/src/components/Visualizer";
import { useTrackMenu } from "../../../mobile/src/components/TrackMenu";
import { DesktopLyricsView } from "./components/DesktopLyricsView";
import { ViolaMark } from "./icons";

type StageMode = "split" | "visualizer" | "lyrics";

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const SLEEP_STEPS = [0, 15, 30, 60];

const MODES: { id: StageMode; label: string }[] = [
  { id: "split", label: "Kapak" },
  { id: "visualizer", label: "Görsel" },
  { id: "lyrics", label: "Sözler" },
];

function StageSeekBar() {
  const { duration, durationMs, seek } = usePlayer();
  const position = usePlayerPosition();
  const [scrub, setScrub] = useState<number | null>(null);
  const progress = durationMs > 0 ? Math.min(1, position / durationMs) : 0;
  const elapsed = formatTime(scrub !== null ? Math.round(scrub * durationMs) : position);

  return (
    <div className="flex w-full items-center gap-3">
      <span className="viola-tabular w-11 text-right text-[12px] font-medium text-white/60">
        {elapsed}
      </span>
      <div className="min-w-0 flex-1">
        <SeekBar
          value={progress}
          onSeek={seek}
          onScrub={setScrub}
          valueText={`${elapsed} / ${duration}`}
        />
      </div>
      <span className="viola-tabular w-11 text-left text-[12px] font-medium text-white/60">
        {duration}
      </span>
    </div>
  );
}

export function NowPlayingStage({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    now,
    current,
    cover,
    tint,
    playing,
    durationMs,
    shuffle,
    repeat,
    speed,
    boosterOn,
    sleepAt,
    toggle,
    next,
    previous,
    toggleShuffle,
    cycleRepeat,
    setSpeed,
    setBooster,
    setSleep,
    isLiked,
    toggleLike,
    onPeer,
  } = usePlayer();
  const menu = useTrackMenu();
  const [mode, setMode] = useState<StageMode>("split");

  if (!open || !now) return null;

  const liked = current ? isLiked(current) : false;
  const nextSpeed = () => {
    const idx = SPEEDS.findIndex((s) => Math.abs(s - speed) < 0.01);
    setSpeed(SPEEDS[(idx + 1) % SPEEDS.length]);
  };
  const sleepMinsLeft = sleepAt > Date.now() ? Math.max(1, Math.ceil((sleepAt - Date.now()) / 60000)) : 0;
  const cycleSleep = () => {
    const currentStep = sleepMinsLeft === 0 ? 0 : sleepMinsLeft <= 15 ? 15 : sleepMinsLeft <= 30 ? 30 : 60;
    const idx = SLEEP_STEPS.indexOf(currentStep);
    setSleep(SLEEP_STEPS[(idx + 1) % SLEEP_STEPS.length]);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Şu an çalıyor"
      className="viola-stage-in fixed inset-x-0 bottom-0 top-[var(--viola-titlebar-h,0px)] z-50 flex flex-col overflow-hidden bg-[#09090b]"
      style={
        tint
          ? {
              backgroundImage: `radial-gradient(circle at 26% 36%, color-mix(in oklab, ${tint} 18%, transparent), transparent 62%)`,
            }
          : undefined
      }
    >
      <header className="relative z-10 flex h-16 shrink-0 items-center justify-between gap-4 px-6 lg:px-10">
        <div className="flex items-center gap-1 rounded-lg bg-white/[0.06] p-1">
          {MODES.map((item) => {
            const active = mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMode(item.id)}
                className={`viola-press rounded-md px-3 py-1 text-[12px] font-medium transition-colors ${
                  active ? "bg-viola-primary text-white" : "text-white/60 hover:text-white"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {/* Hız, güçlendirici ve uyku yalnız bu bilgisayarda çalışır. */}
          {!onPeer && <>
          <button
            type="button"
            onClick={nextSpeed}
            title="Çalma hızı"
            className={`viola-press viola-tabular flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors ${
              speed !== 1
                ? "bg-viola-primary/25 text-white"
                : "text-white/70 hover:bg-white/[0.07] hover:text-white"
            }`}
          >
            <GaugeIcon width={14} height={14} />
            <span>{speed}×</span>
          </button>

          <button
            type="button"
            onClick={() => setBooster(!boosterOn)}
            aria-label="Ses güçlendirici"
            aria-pressed={boosterOn}
            title="Ses güçlendirici"
            className={`viola-press flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
              boosterOn
                ? "bg-viola-primary/25 text-[#e082f0]"
                : "text-white/70 hover:bg-white/[0.07] hover:text-white"
            }`}
          >
            <BoltIcon width={16} height={16} />
          </button>

          <button
            type="button"
            onClick={cycleSleep}
            aria-label="Uyku zamanlayıcısı"
            title={sleepMinsLeft > 0 ? `Uyku zamanlayıcısı: ${sleepMinsLeft} dk` : "Uyku zamanlayıcısı"}
            className={`viola-press viola-tabular flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors ${
              sleepMinsLeft > 0
                ? "bg-viola-primary/25 text-white"
                : "text-white/70 hover:bg-white/[0.07] hover:text-white"
            }`}
          >
            <MoonIcon width={14} height={14} />
            {sleepMinsLeft > 0 && <span>{sleepMinsLeft} dk</span>}
          </button>
          </>}

          <button
            type="button"
            aria-label="Kapat"
            title="Kapat"
            onClick={onClose}
            className="viola-press ml-1 flex h-8 w-8 items-center justify-center rounded-lg text-white/75 transition-colors hover:bg-white/[0.09] hover:text-white"
          >
            <CloseIcon width={18} height={18} />
          </button>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-8 py-4 lg:px-14">
        {mode === "visualizer" ? (
          <div className="relative h-full w-full overflow-hidden rounded-xl bg-black/25">
            <Visualizer tint={tint} free={false} />
            <div className="pointer-events-none absolute bottom-6 left-6 flex items-center gap-3.5">
              <div className="h-14 w-14 overflow-hidden rounded-lg bg-[#17171c]">
                {cover ? (
                  <img src={cover} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <ViolaMark className="h-7 w-7 opacity-80" />
                  </div>
                )}
              </div>
              <div className="min-w-0 max-w-[340px]">
                <p className="truncate font-display text-[17px] font-bold text-white">{now.title}</p>
                <p className="truncate text-[13.5px] text-white/65">{now.artist}</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid h-full w-full max-w-[1320px] grid-cols-1 items-center gap-10 min-[900px]:grid-cols-12">
            <div className="flex flex-col items-center min-[900px]:col-span-5 min-[900px]:items-start">
              <div className="relative aspect-square w-full max-w-[360px] overflow-hidden rounded-xl bg-[#16161b] shadow-[0_24px_64px_rgba(0,0,0,0.6)] xl:max-w-[420px]">
                {cover ? (
                  <img
                    key={cover}
                    src={cover}
                    alt=""
                    draggable={false}
                    className="viola-fade-in h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <ViolaMark className="h-16 w-16 opacity-80" />
                  </div>
                )}
              </div>

              <div className="mt-5 flex w-full max-w-[420px] items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h1 className="truncate font-display text-[24px] font-bold tracking-[-0.025em] text-white xl:text-[28px]">
                    {now.title}
                  </h1>
                  <p className="mt-0.5 truncate text-[14.5px] text-white/65">{now.artist}</p>
                  {current?.album && (
                    <p className="mt-0.5 truncate text-[13px] text-white/40">{current.album}</p>
                  )}
                </div>

                {current && (
                  <div className="flex shrink-0 items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      aria-label={liked ? "Beğenmekten vazgeç" : "Beğen"}
                      onClick={() => toggleLike(current)}
                      className={`viola-press flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
                        liked ? "text-[#d55be6]" : "text-white/65 hover:bg-white/[0.08] hover:text-white"
                      }`}
                    >
                      {liked ? <HeartIcon width={19} height={19} /> : <HeartOutlineIcon width={19} height={19} />}
                    </button>
                    <button
                      type="button"
                      aria-label="Listeye ekle"
                      title="Listeye ekle"
                      onClick={() => menu.open(current, { startView: "lists" })}
                      className="viola-press flex h-9 w-9 items-center justify-center rounded-lg text-white/65 transition-colors hover:bg-white/[0.08] hover:text-white"
                    >
                      <ListIcon width={18} height={18} />
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="relative flex h-full max-h-[540px] min-h-[280px] flex-col overflow-hidden rounded-xl min-[900px]:col-span-7">
              {mode === "lyrics" ? (
                <DesktopLyricsView
                  title={now.title}
                  artist={now.artist}
                  durationMs={durationMs}
                  large
                />
              ) : (
                <Visualizer tint={tint} free={false} />
              )}
            </div>
          </div>
        )}
      </div>

      <footer className="relative z-10 mx-auto flex w-full max-w-[740px] shrink-0 flex-col items-center gap-3 px-8 pb-7 pt-2">
        <StageSeekBar />
        <div className="flex items-center gap-4">
          <button
            type="button"
            aria-label={shuffle ? "Karışık çalmayı kapat" : "Karışık çal"}
            aria-pressed={shuffle}
            disabled={onPeer}
            onClick={toggleShuffle}
            className={`disabled:pointer-events-none disabled:opacity-25 viola-press flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              shuffle ? "text-[#d55be6]" : "text-white/60 hover:bg-white/[0.08] hover:text-white"
            }`}
          >
            <ShuffleIcon width={18} height={18} />
          </button>
          <button
            type="button"
            aria-label="Önceki şarkı"
            onClick={previous}
            className="viola-press flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <PrevIcon width={22} height={22} />
          </button>
          <button
            type="button"
            aria-label={playing ? "Duraklat" : "Oynat"}
            onClick={toggle}
            className="viola-press-soft flex h-13 w-13 items-center justify-center rounded-full bg-white text-[#0a0a0c] transition-opacity hover:opacity-95"
          >
            {playing ? <PauseIcon width={22} height={22} /> : <PlayIcon width={23} height={23} />}
          </button>
          <button
            type="button"
            aria-label="Sonraki şarkı"
            onClick={next}
            className="viola-press flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <NextIcon width={22} height={22} />
          </button>
          <button
            type="button"
            aria-label="Tekrar kipini değiştir"
            aria-pressed={repeat > 0}
            disabled={onPeer}
            onClick={cycleRepeat}
            className={`disabled:pointer-events-none disabled:opacity-25 viola-press flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
              repeat > 0 ? "text-[#d55be6]" : "text-white/60 hover:bg-white/[0.08] hover:text-white"
            }`}
          >
            {repeat === 1 ? <RepeatOneIcon width={18} height={18} /> : <RepeatIcon width={18} height={18} />}
          </button>
        </div>
      </footer>
    </div>
  );
}
