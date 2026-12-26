import type { CSSProperties } from "react";
import { DotsVerticalIcon } from "@viola/ui";
import type { LocalTrack } from "../player/native";
import { formatTime } from "../player/PlayerProvider";
import { usePeerHas } from "../player/remote/store";
import { TrackArt } from "./TrackArt";
import { useTrackMenu } from "./TrackMenu";

type Props = {
  track: LocalTrack;
  active?: boolean;
  onPlay: () => void;
  /** Şarkı menüsünde "Listeden çıkar" seçeneği için kullanıcı listesinin adı. */
  fromList?: string;
  /** Giriş animasyonu sırası (ilk birkaç satır için). */
  stagger?: number;
};

/** Şarkı satırı: kapak, başlık/sanatçı, süre ve üç nokta menüsü. */
export function TrackRow({ track, active = false, onPlay, fromList, stagger }: Props) {
  const menu = useTrackMenu();
  const peerHas = usePeerHas();
  const missing = peerHas !== null && !peerHas(track);
  return (
    <li className={stagger !== undefined ? "viola-stagger" : undefined} style={stagger !== undefined ? ({ "--i": stagger } as CSSProperties) : undefined}>
      <div className="flex items-center">
        <button
          onClick={missing ? () => menu.toast("Bu şarkı bilgisayarda yok") : onPlay}
          className={`viola-press flex min-w-0 flex-1 items-center gap-3 rounded-viola-card py-2.5 text-left ${missing ? "opacity-45" : ""}`}
        >
          <TrackArt uri={track.uri} />
          <div className="min-w-0 flex-1">
            <p className={`truncate text-[15px] font-semibold ${active ? "text-viola-primary" : ""}`}>{track.title}</p>
            <p className="truncate text-xs text-viola-muted">{track.artist}</p>
            {missing && <p className="truncate text-[11px] text-viola-muted">Bilgisayarda yok</p>}
          </div>
          <span className="text-xs text-viola-dim">{formatTime(track.durationMs)}</span>
        </button>
        <button
          aria-label={`${track.title} için menü`}
          onClick={() => menu.open(track, { fromList })}
          className="viola-press -mr-2 p-2.5 text-viola-muted"
        >
          <DotsVerticalIcon width={20} height={20} />
        </button>
      </div>
    </li>
  );
}
