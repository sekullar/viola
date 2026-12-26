import { useRef, type ReactNode } from "react";
import { HeartIcon, HeartOutlineIcon, PauseIcon, PlayIcon } from "./icons";
import { Swap } from "./Swap";

export type NowPlaying = { title: string; artist: string; progress: number; playing: boolean };
type Props = {
  track: NowPlaying;
  cover?: string | null;
  liked?: boolean;
  /** Verilmezse kalp düğmesi gösterilmez (karşı cihazda çalan şarkı yok). */
  onLike?: () => void;
  onOpen: () => void;
  onToggle: () => void;
  /** Başlığın altındaki cihaz rozeti (iki çıkış varken). */
  device?: ReactNode;
};

const TAP_SLOP = 24; // px: bu kadar kayan dokunuş hâlâ "dokunma" sayılır
const SWIPE_UP = 16; // px: yukarı kaydırma da oynatıcıyı açar

/**
 * Oynatıcıyı açma, click yerine pointerup ile yapılır: tarayıcı parmak birkaç piksel kayınca (özellikle oynatıcıyı
 * aşağı çekip kapattıktan hemen sonraki hızlı dokunuşta) click üretmiyordu, ilk dokunuş boşa gidiyordu.
 * click yine dinlenir (klavye/TalkBack yalnızca click gönderir); ikisi birden gelse de açmak zararsızdır.
 */
export function MiniPlayer({ track, cover, liked = false, onLike, onOpen, onToggle, device }: Props) {
  const start = useRef<{ x: number; y: number } | null>(null);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Oynatıcıyı aç: ${track.title}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      onPointerDown={(e) => {
        // Çal/duraklat düğmesi ve kalp simgesindeki dokunuş oynatıcıyı açmasın.
        start.current = e.isPrimary && !(e.target as Element).closest("button, svg") ? { x: e.clientX, y: e.clientY } : null;
      }}
      onPointerUp={(e) => {
        const s = start.current;
        start.current = null;
        if (!s) return;
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        if (Math.hypot(dx, dy) < TAP_SLOP || dy < -SWIPE_UP) onOpen();
      }}
      onPointerCancel={() => (start.current = null)}
      style={{ touchAction: "none" }}
      className="viola-press relative mx-auto mb-4 flex h-[54px] w-[92vw] items-center justify-between overflow-hidden rounded-viola-control border-[0.5px] border-viola-mini-border bg-viola-mini-bg px-3"
    >
      <div className="absolute inset-x-0 bottom-0 h-[2px] bg-viola-track">
        <div className="h-full w-full origin-left bg-viola-primary" style={{ transform: `scaleX(${track.progress})` }} />
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-viola-art-1">
          <Swap id={cover ?? ""} kind="cover" className="h-full w-full">
            {cover && <img src={cover} alt="" draggable={false} className="h-full w-full object-cover" />}
          </Swap>
        </div>
        <div className="min-w-0">
          <Swap id={`${track.title}|${track.artist}`}>
            <p className="max-w-[46vw] truncate text-sm font-semibold leading-[18px]">{track.title}</p>
          </Swap>
          {device && <div className="mt-0.5">{device}</div>}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {onLike && <button
          aria-label={liked ? "Beğenmekten vazgeç" : "Beğen"}
          aria-pressed={liked}
          onClick={(e) => {
            e.stopPropagation();
            onLike();
          }}
          className="p-1"
        >
          {liked ? (
            <HeartIcon width={22} height={22} className="text-viola-primary" />
          ) : (
            <HeartOutlineIcon width={22} height={22} className="text-viola-muted" />
          )}
        </button>}
        <button
          aria-label={track.playing ? "Duraklat" : "Oynat"}
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-viola-primary"
        >
          {track.playing ? <PauseIcon width={14} height={14} /> : <PlayIcon width={14} height={14} />}
        </button>
      </div>
    </div>
  );
}
