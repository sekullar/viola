import { useEffect, useRef, useState } from "react";
import { setDesktopVolume, subscribeDesktopVolume } from "../native-desktop";
import {
  HeartIcon,
  HeartOutlineIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  QueueIcon,
  RepeatIcon,
  RepeatOneIcon,
  SeekBar,
  ShuffleIcon,
  Swap,
} from "@viola/ui";
import { formatTime, usePlayer, usePlayerPosition } from "../../../mobile/src/player/PlayerProvider";
import { setPeerVolume, useRemote } from "../../../mobile/src/player/remote/store";
import { PeerOutput } from "./components/PeerOutput";
import {
  ExpandIcon,
  LyricsIcon,
  ViolaMark,
  VolumeHighIcon,
  VolumeLowIcon,
  VolumeMuteIcon,
  WaveformIcon,
} from "./icons";
import type { RightPanelTab } from "./types";

type Props = {
  panelOpen: boolean;
  panelTab: RightPanelTab;
  onSelectPanelTab: (tab: RightPanelTab) => void;
  onOpenStage: () => void;
};

function SeekCluster({ disabled }: { disabled: boolean }) {
  const { duration, durationMs, seek } = usePlayer();
  const position = usePlayerPosition();
  const [scrub, setScrub] = useState<number | null>(null);

  const progress = durationMs > 0 ? Math.min(1, position / durationMs) : 0;
  const shownMs = scrub !== null ? Math.round(scrub * durationMs) : position;
  const elapsed = formatTime(shownMs);

  return (
    <div className={`flex w-full items-center gap-2.5 ${disabled ? "pointer-events-none opacity-40" : ""}`}>
      <span className="viola-tabular w-10 text-right text-[11px] font-medium text-[#7e7d87]">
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
      <span className="viola-tabular w-10 text-left text-[11px] font-medium text-[#7e7d87]">
        {duration}
      </span>
    </div>
  );
}

const VOLUME_STORAGE_KEY = "viola.desktop.volume.ui";

function loadInitialVolume(): number {
  try {
    const stored = localStorage.getItem(VOLUME_STORAGE_KEY);
    const raw = stored === null ? NaN : Number(stored);
    return Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 80;
  } catch {
    return 80;
  }
}

export function PlayerBar({ panelOpen, panelTab, onSelectPanelTab, onOpenStage }: Props) {
  const {
    now,
    current,
    cover,
    playing,
    shuffle,
    repeat,
    toggle,
    next,
    previous,
    toggleShuffle,
    cycleRepeat,
    isLiked,
    toggleLike,
    library,
    playTrack,
    onPeer,
  } = usePlayer();
  const peerVolume = useRemote().peer?.volume ?? null;

  const [volume, setVolume] = useState<number>(loadInitialVolume);
  const [muted, setMuted] = useState(false);

  const ownVolume = muted ? 0 : volume;
  useEffect(() => {
    setDesktopVolume(ownVolume / 100);
  }, [ownVolume]);
  // Ses telefondan değiştirildiyse çubuk da ona uyar.
  useEffect(
    () =>
      subscribeDesktopVolume((v) => {
        const next = Math.round(v * 100);
        if (next === ownVolume) return;
        setMuted(false);
        setVolume(next);
      }),
    [ownVolume],
  );
  // Çıkış telefonken ses çubuğu telefonunkini gösterir ve değiştirir; eski sürüm sesini bildirmez: çubuk pasif.
  const volumeUnknown = onPeer && peerVolume === null;
  const effectiveVolume = onPeer ? Math.round((peerVolume ?? 0) * 100) : ownVolume;
  const unmuteTo = useRef(0.5);
  const liked = current ? isLiked(current) : false;

  const updateVolume = (nextVal: number) => {
    const clamped = Math.max(0, Math.min(100, nextVal));
    if (onPeer) {
      setPeerVolume(clamped / 100);
      return;
    }
    setVolume(clamped);
    if (clamped > 0 && muted) setMuted(false);
    try {
      localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
    } catch {
      /* yok say */
    }
  };

  const toggleMute = () => {
    if (onPeer) {
      if (peerVolume) unmuteTo.current = peerVolume;
      setPeerVolume(peerVolume ? 0 : unmuteTo.current);
      return;
    }
    setMuted((m) => !m);
  };

  const handlePlayPress = () => {
    if (now) {
      toggle();
    } else if (library.length > 0) {
      playTrack(0);
    }
  };

  const repeatLabel =
    repeat === 0 ? "Tekrar kapalı" : repeat === 1 ? "Tek şarkıyı tekrarla" : "Tüm listeyi tekrarla";

  const VolumeIcon =
    effectiveVolume === 0 ? VolumeMuteIcon : effectiveVolume < 50 ? VolumeLowIcon : VolumeHighIcon;

  const panelButtons: { tab: RightPanelTab; label: string; icon: typeof QueueIcon }[] = [
    { tab: "queue", label: "Kuyruk", icon: QueueIcon },
    { tab: "lyrics", label: "Sözler", icon: LyricsIcon },
    { tab: "visualizer", label: "Görselleştirme", icon: WaveformIcon },
  ];

  return (
    <footer
      aria-label="Oynatıcı"
      className="relative z-30 flex h-[84px] shrink-0 items-center justify-between gap-4 border-t border-white/[0.07] bg-[#0b0b0e] px-4 lg:px-5"
    >
      {/* Sol: Şu an çalan şarkı */}
      <div className="flex w-[26%] min-w-[200px] max-w-[340px] items-center gap-3">
        <button
          type="button"
          disabled={!now}
          onClick={onOpenStage}
          aria-label="Tam ekran oynatıcıyı aç"
          className="viola-press group relative h-[50px] w-[50px] shrink-0 overflow-hidden rounded-lg bg-[#17171c] disabled:cursor-default disabled:opacity-55"
        >
          <Swap id={cover ?? ""} kind="cover" className="h-full w-full">
            {cover ? (
              <img src={cover} alt="" draggable={false} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <ViolaMark className="h-5 w-5 opacity-70" />
              </div>
            )}
          </Swap>
          {now && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              <ExpandIcon width={16} height={16} className="text-white" />
            </span>
          )}
        </button>

        <Swap id={now ? `${now.title}|${now.artist}` : ""} className="min-w-0 flex-1">
          {now ? (
            <>
              <button
                type="button"
                onClick={onOpenStage}
                className="block max-w-full truncate text-left text-[13.5px] font-semibold text-viola-text hover:underline"
              >
                {now.title}
              </button>
              <p className="truncate text-[12px] text-[#96949f]">{now.artist}</p>
            </>
          ) : (
            <p className="truncate text-[13px] text-[#72717b]">{onPeer ? "Telefonda çalan yok: bir şarkı seç" : "Seçili şarkı yok"}</p>
          )}
        </Swap>

        {current && (
          <button
            type="button"
            aria-label={liked ? "Beğenmekten vazgeç" : "Beğen"}
            aria-pressed={liked}
            onClick={() => toggleLike(current)}
            className={`viola-press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
              liked ? "text-[#d55be6]" : "text-[#8c8a96] hover:bg-white/[0.06] hover:text-viola-text"
            }`}
          >
            {liked ? <HeartIcon width={17} height={17} /> : <HeartOutlineIcon width={17} height={17} />}
          </button>
        )}
      </div>

      {/* Orta: Taşıma kontrolleri + İlerleme çubuğu */}
      <div className="flex min-w-0 flex-1 max-w-[580px] flex-col items-center gap-1.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label={shuffle ? "Karışık çalmayı kapat" : "Karışık çal"}
            aria-pressed={shuffle}
            title={onPeer ? "Karışık çalma telefondan ayarlanır" : "Karışık"}
            disabled={onPeer}
            onClick={toggleShuffle}
            className={`viola-press relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:pointer-events-none disabled:opacity-25 ${
              shuffle
                ? "text-[#d55be6]"
                : "text-[#8c8a96] hover:bg-white/[0.06] hover:text-viola-text"
            }`}
          >
            <ShuffleIcon width={16} height={16} />
            {shuffle && (
              <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-viola-primary" aria-hidden />
            )}
          </button>

          <button
            type="button"
            aria-label="Önceki şarkı"
            title="Önceki"
            disabled={!now}
            onClick={previous}
            className="viola-press flex h-8 w-8 items-center justify-center rounded-full text-[#cfced8] transition-colors hover:bg-white/[0.07] hover:text-white disabled:opacity-35"
          >
            <PrevIcon width={18} height={18} />
          </button>

          <button
            type="button"
            aria-label={playing ? "Duraklat" : "Oynat"}
            title={playing ? "Duraklat" : "Oynat"}
            disabled={!now && library.length === 0}
            onClick={handlePlayPress}
            className="viola-press-soft flex h-9 w-9 items-center justify-center rounded-full bg-viola-text text-[#0a0a0c] transition-colors hover:bg-white disabled:opacity-35"
          >
            {playing ? <PauseIcon width={17} height={17} /> : <PlayIcon width={18} height={18} />}
          </button>

          <button
            type="button"
            aria-label="Sonraki şarkı"
            title="Sonraki"
            disabled={!now}
            onClick={next}
            className="viola-press flex h-8 w-8 items-center justify-center rounded-full text-[#cfced8] transition-colors hover:bg-white/[0.07] hover:text-white disabled:opacity-35"
          >
            <NextIcon width={18} height={18} />
          </button>

          <button
            type="button"
            aria-label={repeatLabel}
            aria-pressed={repeat > 0}
            title={onPeer ? "Tekrar telefondan ayarlanır" : repeatLabel}
            disabled={onPeer}
            onClick={cycleRepeat}
            className={`viola-press relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors disabled:pointer-events-none disabled:opacity-25 ${
              repeat > 0
                ? "text-[#d55be6]"
                : "text-[#8c8a96] hover:bg-white/[0.06] hover:text-viola-text"
            }`}
          >
            {repeat === 1 ? <RepeatOneIcon width={16} height={16} /> : <RepeatIcon width={16} height={16} />}
            {repeat > 0 && (
              <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-viola-primary" aria-hidden />
            )}
          </button>
        </div>

        <SeekCluster disabled={!now} />
      </div>

      {/* Sağ: Yan panel sekmeleri + Ses + Tam ekran; telefon bağlıyken altında cihaz seçici */}
      <div className="flex w-[26%] min-w-[258px] max-w-[340px] flex-col items-end gap-1">
      <div className="flex items-center justify-end gap-1">
        {panelButtons.map(({ tab, label, icon: Icon }) => {
          const active = panelOpen && panelTab === tab;
          return (
            <button
              key={tab}
              type="button"
              aria-label={label}
              aria-pressed={active}
              title={label}
              onClick={() => onSelectPanelTab(tab)}
              className={`viola-press relative flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                active
                  ? "text-[#d55be6]"
                  : "text-[#8c8a96] hover:bg-white/[0.06] hover:text-viola-text"
              }`}
            >
              <Icon width={17} height={17} />
              {active && (
                <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-viola-primary" aria-hidden />
              )}
            </button>
          );
        })}

        <div className="mx-1.5 h-4 w-px bg-white/[0.08]" aria-hidden />

        <div className={`flex items-center gap-1.5 ${volumeUnknown ? "pointer-events-none opacity-30" : ""}`}>
          <button
            type="button"
            aria-label={(!onPeer && muted) || effectiveVolume === 0 ? "Sesi aç" : "Sesi kapat"}
            onClick={toggleMute}
            className="viola-press flex h-8 w-8 items-center justify-center rounded-lg text-[#96949f] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
          >
            <VolumeIcon width={17} height={17} />
          </button>
          <input
            type="range"
            aria-label={onPeer ? "Telefonun sesi" : "Ses seviyesi"}
            disabled={volumeUnknown}
            min={0}
            max={100}
            step={1}
            value={effectiveVolume}
            onChange={(e) => updateVolume(Number(e.target.value))}
            className="viola-vol-range w-[72px] lg:w-[88px]"
            style={{
              background: `linear-gradient(90deg, var(--color-viola-primary) 0%, var(--color-viola-primary) ${effectiveVolume}%, rgba(255,255,255,0.16) ${effectiveVolume}%, rgba(255,255,255,0.16) 100%)`,
            }}
          />
        </div>

        <button
          type="button"
          aria-label="Tam ekran oynatıcı"
          title="Tam ekran"
          disabled={!now}
          onClick={onOpenStage}
          className="viola-press ml-0.5 flex h-8 w-8 items-center justify-center rounded-lg text-[#8c8a96] transition-colors hover:bg-white/[0.06] hover:text-viola-text disabled:opacity-30"
        >
          <ExpandIcon width={16} height={16} />
        </button>
      </div>
      <PeerOutput />
      </div>
    </footer>
  );
}
