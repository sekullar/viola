import { ComputerIcon, DeviceSwitch, PhoneIcon, type DeviceOption } from "@viola/ui";
import { usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import type { OutputId } from "../../../../mobile/src/player/remote/logic";
import { selectOutput, useRemote } from "../../../../mobile/src/player/remote/store";

const OUTPUTS: DeviceOption<OutputId>[] = [
  { id: "local", label: "Bu bilgisayar", icon: ComputerIcon },
  { id: "peer", label: "Telefon", icon: PhoneIcon },
];

/** Çalma çubuğunun cihaz seçicisi ve çalma devri düğmesi; yalnız telefon bağlıyken görünür. */
export function PeerOutput() {
  const { online, output, transferring } = useRemote();
  const { current, onPeer, transfer } = usePlayer();
  if (!online) return null;

  return (
    <div className="viola-swap-in flex max-w-full items-center gap-1.5">
      <DeviceSwitch compact options={OUTPUTS} value={output} onChange={selectOutput} className="w-[222px] shrink" />
      {current && (
        <button
          type="button"
          disabled={transferring}
          aria-label={onPeer ? "Burada çal" : "Telefona aktar"}
          title={onPeer ? "Çalan şarkı telefonda durur, burada kaldığı yerden sürer" : "Çalan şarkı burada durur, telefonda kaldığı yerden sürer"}
          onClick={() => void transfer(onPeer ? "local" : "peer")}
          className="viola-press flex h-[30px] min-w-[30px] shrink-0 items-center justify-center whitespace-nowrap rounded-full bg-white/[0.08] px-2 xl:px-3 text-[11.5px] font-medium text-viola-text transition-colors hover:bg-white/[0.14] disabled:opacity-45"
        >
          <span className="hidden xl:inline">{onPeer ? "Burada çal" : "Telefona aktar"}</span>
          <span className="xl:hidden">{onPeer ? <ComputerIcon width={14} height={14} /> : <PhoneIcon width={14} height={14} />}</span>
        </button>
      )}
    </div>
  );
}
