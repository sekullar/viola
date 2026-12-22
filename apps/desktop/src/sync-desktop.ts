import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { applyRemoteSnapshot, getSyncSnapshot } from "../../mobile/src/player/userData";

export type SyncStatus = {
  paired: boolean;
  phoneName?: string;
  listening: boolean;
  port?: number;
  hosts: string[];
  lastSyncAt?: number;
  pairing: boolean;
  autoPhoneix: boolean;
  viaPhoneix?: boolean;
  phoneixConnected?: boolean;
  phoneixPending?: boolean;
  transport?: "phoneix" | "lan" | "none";
};

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
const emptyStatus: SyncStatus = {
  paired: false,
  listening: false,
  hosts: [],
  pairing: false,
  autoPhoneix: false,
  viaPhoneix: false,
  phoneixConnected: false,
  phoneixPending: false,
  transport: "none",
};

export function getSyncStatus(): Promise<SyncStatus> {
  return inTauri ? invoke<SyncStatus>("sync_status") : Promise.resolve({ ...emptyStatus });
}

export function startPairing(): Promise<{ uri: string }> {
  return inTauri ? invoke<{ uri: string }>("sync_pair_start") : Promise.reject(new Error("Eşleşme masaüstü uygulamasında kullanılabilir."));
}

export async function cancelPairing(): Promise<void> {
  if (inTauri) await invoke("sync_pair_cancel");
}

export async function unpair(): Promise<void> {
  if (inTauri) await invoke("sync_unpair");
}

export async function setAutoPhoneix(on: boolean): Promise<void> {
  if (inTauri) await invoke("sync_set_auto_phoneix", { on });
}

export function getPhoneixStatus(): Promise<{ available: boolean; paired: boolean; phone?: string; bridge: boolean }> {
  return inTauri
    ? invoke("phoneix_status")
    : Promise.resolve({ available: false, paired: false, bridge: false });
}

export type PhoneixEnableResult = { ok: boolean; allowed: boolean | null; error?: string };

export function enableViaPhoneix(): Promise<PhoneixEnableResult> {
  return inTauri
    ? invoke<PhoneixEnableResult>("sync_phoneix_enable")
    : Promise.resolve({ ok: false, allowed: false, error: "Phoneix masaüstü uygulamasında kullanılabilir." });
}

export async function disableViaPhoneix(): Promise<void> {
  if (inTauri) await invoke("sync_phoneix_disable");
}

// Shell compatibility until its Phoneix control is migrated.
export const pairViaPhoneix = async (): Promise<boolean> => (await enableViaPhoneix()).allowed === true;

export function subscribeSyncStatus(cb: (status: SyncStatus) => void): () => void {
  if (!inTauri) return () => undefined;
  let disposed = false;
  let unlisten: UnlistenFn | undefined;
  void listen<SyncStatus>("sync-status", ({ payload }) => cb(payload)).then((fn) => {
    if (disposed) fn();
    else unlisten = fn;
  });
  return () => {
    disposed = true;
    unlisten?.();
  };
}

let bridgeStarted = false;
export function initSyncBridge(): void {
  if (!inTauri || bridgeStarted) return;
  bridgeStarted = true;
  void listen<{ id: string; snapshot: string }>("sync-incoming", async ({ payload }) => {
    try {
      const merged = applyRemoteSnapshot(payload.snapshot);
      await invoke("sync_reply", {
        id: payload.id,
        snapshot: getSyncSnapshot(),
        changed: merged.changed,
      });
    } catch {
      // Hata durumunda Rust tarafındaki beş saniyelik sınır güvenli busy yanıtı üretir.
    }
  }).catch(() => {
    bridgeStarted = false;
  });
}
