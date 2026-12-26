import { ComputerIcon, PhoneIcon, SeekBar, VolumeIcon, type DeviceOption } from "@viola/ui";
import { usePlayer } from "../player/PlayerProvider";
import type { OutputId } from "../player/remote/logic";
import { setPeerVolume, useRemote } from "../player/remote/store";

/** Telefondaki tek oynatıcının iki çıkışı. */
export const OUTPUTS: DeviceOption<OutputId>[] = [
  { id: "local", label: "Bu telefon", icon: PhoneIcon },
  { id: "peer", label: "Bilgisayar", icon: ComputerIcon },
];

/** Tam oynatıcının alt satırı: bilgisayar etkinken onun sesi, yanında çalma devri düğmesi. */
export function PeerControls() {
  const { onPeer, transfer, current } = usePlayer();
  const { peer, transferring } = useRemote();
  const volume = onPeer ? peer?.volume ?? null : null;

  return (
    <div className="flex h-10 items-center justify-center gap-4">
      {volume !== null && (
        <div className="flex min-w-0 flex-1 items-center gap-3 text-white/55">
          <VolumeIcon width={18} height={18} className="shrink-0" />
          <SeekBar
            label="Bilgisayarın sesi"
            value={volume}
            valueText={`%${Math.round(volume * 100)}`}
            onScrub={(v) => v !== null && setPeerVolume(v)}
            onSeek={setPeerVolume}
          />
        </div>
      )}
      {current && (
        <button
          type="button"
          disabled={transferring}
          onClick={() => void transfer(onPeer ? "local" : "peer")}
          className="viola-press flex h-9 shrink-0 items-center gap-2 rounded-full bg-white/[0.1] px-4 text-[13px] font-semibold text-viola-text disabled:opacity-50"
        >
          {onPeer ? <PhoneIcon width={15} height={15} /> : <ComputerIcon width={15} height={15} />}
          {onPeer ? "Telefonda çal" : "Bilgisayara aktar"}
        </button>
      )}
    </div>
  );
}
