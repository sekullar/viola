import type { CSSProperties } from "react";
import type { LocalTrack } from "../../player/native";
import type { Mix } from "../../player/statsTypes";
import { CoverCollage } from "./TrackCover";

type Props = {
  staggerIndex: number;
  mixes: Mix[];
  onPlayMix: (tracks: LocalTrack[]) => void;
};

/**
 * "Mixler": 152px kare 2×2 gerçek kapak kolajı, altında düz mix adı ve şarkı sayısı.
 */
export function MixSection({ staggerIndex, mixes, onPlayMix }: Props) {
  const valid = mixes.filter((m) => m.tracks.length > 0);
  if (valid.length === 0) return null;

  return (
    <section
      aria-label="Mixler"
      className="home-enter mt-8"
      style={{ "--s": staggerIndex } as CSSProperties}
    >
      <h2 className="mb-3 px-4 font-display text-[20px] font-bold leading-tight text-viola-text">Mixler</h2>

      <div className="viola-scroll-x flex gap-3 overflow-x-auto px-4">
        {valid.map((mix) => {
          const uris = mix.tracks.slice(0, 4).map((t) => t.uri);
          return (
            <button
              key={mix.id}
              type="button"
              aria-label={`${mix.title}, ${mix.tracks.length} şarkı, çal`}
              onClick={() => onPlayMix(mix.tracks)}
              className="home-press flex w-[152px] shrink-0 flex-col text-left"
            >
              <CoverCollage uris={uris} size={160} className="h-[152px] w-[152px] rounded-lg" />
              <p className="mt-2 truncate text-[14px] font-semibold leading-snug text-viola-text">
                {mix.title}
              </p>
              <p className="mt-0.5 text-[12px] font-normal leading-snug text-viola-text/60">
                {mix.tracks.length} şarkı
              </p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
