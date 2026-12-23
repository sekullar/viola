import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LocalTrack } from "./native";
import { usePeerLink } from "./presence";
import { ViolaSync, type FileTransferStatus } from "./syncClient";

/** Bilgisayara müzik gönderme: seçim penceresi durumu ve aktarım istemcisi. Aktarımı Phoneix yürütür (yalnız yerel ağ). */

type Sheet = { open: boolean; preselect: LocalTrack[] };
let sheet: Sheet = { open: false, preselect: [] };
const subs = new Set<() => void>();
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
function setSheet(next: Sheet) {
  sheet = next;
  subs.forEach((f) => f());
}
export const openSendToPc = (preselect: LocalTrack[] = []) => setSheet({ open: true, preselect });
export const closeSendToPc = () => setSheet({ open: false, preselect: [] });
export const useSendToPcSheet = (): Sheet => useSyncExternalStore(subscribe, () => sheet);

export type SendBlock = "" | "notpaired" | "phoneix-old" | "offline" | "not-lan";

/** Gönderme şu an mümkün mü; değilse nedeni. Yalnız yerel ağda (Wi-Fi/hotspot, mobil veri sayılmayan yol) izin verilir. */
export function useCanSend(): { ok: boolean; block: SendBlock } {
  const link = usePeerLink();
  if (!link) return { ok: false, block: "notpaired" };
  if (!link.pcOnline) return { ok: false, block: "offline" };
  if (!link.fileSend) return { ok: false, block: "phoneix-old" };
  if (link.via !== "lan" || link.metered) return { ok: false, block: "not-lan" };
  return { ok: true, block: "" };
}

export const blockText: Record<SendBlock, string> = {
  "": "",
  notpaired: "Önce Phoneix ile bilgisayarla eşleş",
  "phoneix-old": "Phoneix'i güncelle (dosya gönderme eksik)",
  offline: "Bilgisayara bağlı değil",
  "not-lan": "Wi-Fi ile bağlıyken gönderilebilir",
};

const IDLE: FileTransferStatus = { state: "none" };

/** Etkin aktarımın durumu (aktarım sürerken saniyede bir yoklanır). */
export function useFileTransfer() {
  const [status, setStatus] = useState<FileTransferStatus>(IDLE);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alive = useRef(true);

  const poll = useCallback(async () => {
    let s: FileTransferStatus = IDLE;
    try {
      s = await ViolaSync.filesStatus();
    } catch {
      /* eklenti yok */
    }
    if (!alive.current) return;
    setStatus(s);
    clearTimeout(timer.current);
    if (s.state === "running" || s.state === "waiting") timer.current = setTimeout(() => void poll(), 1000);
  }, []);

  useEffect(() => {
    alive.current = true;
    void poll();
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, [poll]);

  const start = useCallback(
    async (tracks: LocalTrack[]): Promise<{ ok: boolean; error?: string }> => {
      try {
        const r = await ViolaSync.filesSend({ uris: tracks.map((t) => t.uri) });
        if (r.ok) void poll();
        return { ok: !!r.ok, error: r.error };
      } catch {
        return { ok: false, error: "failed" };
      }
    },
    [poll],
  );

  const cancel = useCallback(async () => {
    try {
      await ViolaSync.filesCancel();
    } catch {
      /* yok say */
    }
    void poll();
  }, [poll]);

  return { status, start, cancel, refresh: poll };
}

export function sendErrorText(error?: string): string {
  switch (error) {
    case "unsupported":
      return "Phoneix'i güncelle (dosya gönderme eksik)";
    case "notpaired":
      return "Önce Phoneix ile bilgisayarla eşleş";
    case "denied":
      return "Phoneix izin vermedi";
    case "toomany":
      return "En çok 500 şarkı gönderilebilir";
    case "busy":
      return "Zaten bir aktarım sürüyor";
    default:
      return "Gönderilemedi";
  }
}
