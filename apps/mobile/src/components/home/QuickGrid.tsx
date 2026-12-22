import type { CSSProperties, ReactNode } from "react";
import { DownloadIcon, HeartIcon } from "@viola/ui";
import { LIKED_NAME } from "../../player/userData";
import { ClockIcon, FolderIcon } from "./icons";
import { CoverTile } from "./TrackCover";

type ShortcutCovers = {
  liked?: string;
  recentlyAdded?: string;
  downloaded?: string;
  local?: string;
};

type Props = {
  staggerIndex: number;
  covers: ShortcutCovers;
  onLiked: () => void;
  onRecentlyAdded: () => void;
  onDownloaded: () => void;
  onLocal: () => void;
};

type Item = {
  id: string;
  title: string;
  uri?: string;
  icon: ReactNode;
  onClick: () => void;
};

/** 2×2 kısayol ızgarası: 56px satır, sol 56px kare kapak/nötr ikon, tek satır başlık. */
export function QuickGrid({
  staggerIndex,
  covers,
  onLiked,
  onRecentlyAdded,
  onDownloaded,
  onLocal,
}: Props) {
  const items: Item[] = [
    {
      id: "liked",
      title: LIKED_NAME,
      uri: covers.liked,
      icon: <HeartIcon width={20} height={20} className="text-viola-text/70" />,
      onClick: onLiked,
    },
    {
      id: "recent-added",
      title: "Son eklenenler",
      uri: covers.recentlyAdded,
      icon: <ClockIcon width={20} height={20} className="text-viola-text/70" />,
      onClick: onRecentlyAdded,
    },
    {
      id: "downloaded",
      title: "İndirilenler",
      uri: covers.downloaded,
      icon: <DownloadIcon width={20} height={20} className="text-viola-text/70" />,
      onClick: onDownloaded,
    },
    {
      id: "local",
      title: "Yerel",
      uri: covers.local,
      icon: <FolderIcon width={20} height={20} className="text-viola-text/70" />,
      onClick: onLocal,
    },
  ];

  return (
    <section
      aria-label="Kısayollar"
      className="home-enter mt-4 px-4"
      style={{ "--s": staggerIndex } as CSSProperties}
    >
      <div className="grid grid-cols-2 gap-2">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-label={item.title}
            onClick={item.onClick}
            className="home-press flex h-14 items-center overflow-hidden rounded-lg bg-viola-surface-2 text-left"
          >
            <CoverTile
              uri={item.uri}
              size={128}
              className="h-14 w-14 rounded-none bg-viola-track/60"
              fallback={item.icon}
            />
            <span className="min-w-0 flex-1 whitespace-nowrap pl-2.5 pr-2 text-[13px] font-semibold leading-tight text-viola-text min-[400px]:text-[14px]">
              {item.title}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
