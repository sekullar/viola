import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { TrackArt } from "../TrackArt";
import { MusicNoteIcon } from "./icons";

type CoverTileProps = {
  uri?: string;
  imageSrc?: string;
  size?: number;
  className?: string;
  fallback?: ReactNode;
};

/**
 * Tek kapak kutusu: gerçek kapak (TrackArt veya kayıtlı kapak) yüklenir,
 * kapak yoksa nötr yüzey + sade ikon görünür.
 */
export function CoverTile({
  uri,
  imageSrc,
  size = 256,
  className = "h-32 w-32 rounded-lg",
  fallback,
}: CoverTileProps) {
  const imgRef = useRef<HTMLImageElement>(null);

  useLayoutEffect(() => {
    const img = imgRef.current;
    if (!img) return;
    if (img.complete && img.naturalWidth > 0) {
      img.setAttribute("data-loaded", "");
    } else {
      img.removeAttribute("data-loaded");
    }
  }, [imageSrc]);

  return (
    <div className={`relative shrink-0 overflow-hidden bg-viola-surface-2 ${className}`}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center text-viola-text/35"
      >
        {fallback ?? <MusicNoteIcon width={24} height={24} />}
      </div>
      {imageSrc ? (
        <img
          ref={imgRef}
          src={imageSrc}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={(e) => e.currentTarget.setAttribute("data-loaded", "")}
          className="home-art-fade relative h-full w-full object-cover"
        />
      ) : uri ? (
        <TrackArt uri={uri} size={size} fade className="home-art-clear relative h-full w-full !rounded-none" />
      ) : null}
    </div>
  );
}

type CoverCollageProps = {
  uris: string[];
  size?: number;
  className?: string;
  animateCells?: boolean;
};

const CELL_TONES = [
  "bg-viola-surface-2",
  "bg-viola-track/70",
  "bg-viola-track/55",
  "bg-viola-surface-2",
];

/**
 * 2×2 kapak kolajı (Mix kartları ve Wrapped banner'ı için).
 * İlk 4 şarkının gerçek kapağını TrackArt ile gösterir; gradyan kullanmaz.
 */
export function CoverCollage({
  uris,
  size = 160,
  className = "h-[152px] w-[152px] rounded-lg",
  animateCells = false,
}: CoverCollageProps) {
  const slots = [0, 1, 2, 3].map((i) => (uris.length > 0 ? uris[i % uris.length] : undefined));

  return (
    <div className={`grid shrink-0 grid-cols-2 grid-rows-2 gap-px overflow-hidden bg-viola-bg ${className}`}>
      {slots.map((uri, idx) => (
        <div
          key={`${idx}-${uri ?? "empty"}`}
          className={`relative h-full w-full overflow-hidden ${CELL_TONES[idx]} ${animateCells ? "home-collage-in" : ""}`}
          style={animateCells ? ({ "--i": idx } as CSSProperties) : undefined}
        >
          {!uri && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center text-viola-text/25"
            >
              <MusicNoteIcon width={16} height={16} />
            </span>
          )}
          {uri && (
            <TrackArt uri={uri} size={size} fade className="home-art-clear relative h-full w-full !rounded-none" />
          )}
        </div>
      ))}
    </div>
  );
}
