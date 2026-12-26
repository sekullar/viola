import { useCallback, useSyncExternalStore } from "react";
import { parsePeerSnapshot, parseReply, peerErrorText, type PeerReply } from "./remote/logic";
import { connectPeer, notice, setPeerOnline, setPeerSnapshot } from "./remote/store";
import { ViolaSync, refreshSyncState, type RawPeerPresence } from "./syncClient";

/**
 * Tek oynatıcının telefon taşıyıcısı (PRESENCE_SPEC.md): bilgisayarın durumunu ortak depoya (remote/store) aktarır,
 * istekleri Phoneix köprüsüne iletir. Yalnız Phoneix taşıyıcısı etkinken (transport === "phoneix") çalışır.
 */
export type PeerLink = { pcOnline: boolean; via: "lan" | "tailscale" | "offline"; metered: boolean; fileSend: boolean };

type StoreSnapshot = {
  enabled: boolean;
  transport: "lan" | "phoneix" | "";
  /** Phoneix köprüsünün bağlantı durumu; bilinmiyorsa null. */
  link: PeerLink | null;
};

let snap: StoreSnapshot = { enabled: true, transport: "", link: null };
let initialized = false;
const subs = new Set<() => void>();

function update(patch: Partial<StoreSnapshot>) {
  const next: StoreSnapshot = { ...snap, ...patch };
  if (next.enabled !== snap.enabled || next.transport !== snap.transport || next.link !== snap.link) {
    snap = next;
    subs.forEach((f) => f());
  }
  setPeerOnline(snap.enabled && snap.transport === "phoneix" && !!snap.link?.pcOnline);
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

function acceptPresence(raw: RawPeerPresence | null) {
  setPeerSnapshot(raw ? parsePeerSnapshot(raw, Number(raw.receivedAt) || Date.now()) : null);
}

let inflightRefresh: Promise<void> | null = null;
function refreshPresence(): Promise<void> {
  inflightRefresh ??= (async () => {
    try {
      const r = await ViolaSync.presenceGet();
      const transport = r.transport ?? "";
      const enabled = typeof r.enabled === "boolean" ? r.enabled : true;
      update({ enabled, transport });
      acceptPresence(transport === "phoneix" && enabled ? r.presence : null);
    } catch {
      update({ transport: "" }); // tarayıcı: eklenti yok
    } finally {
      inflightRefresh = null;
    }
  })();
  return inflightRefresh;
}

const LINK_POLL_MS = 10_000;
let inflightLink: Promise<void> | null = null;
/** Bilgisayar bağlantısını Phoneix'ten sorar; kopmuşsa çıkış telefona döner. */
function refreshLink(): Promise<void> {
  inflightLink ??= (async () => {
    try {
      const r = await ViolaSync.linkStatus();
      const prev = snap.link;
      const link: PeerLink = { pcOnline: !!r.pcOnline, via: r.via ?? "offline", metered: !!r.metered, fileSend: !!r.fileSend };
      const same = prev && prev.pcOnline === link.pcOnline && prev.via === link.via && prev.metered === link.metered && prev.fileSend === link.fileSend;
      update({ link: same ? prev : link });
      // Bağlantı geri geldiyse son bilinen durum depodan yeniden okunur.
      if (link.pcOnline && !prev?.pcOnline) await refreshPresence();
    } catch {
      /* eklenti yok */
    } finally {
      inflightLink = null;
    }
  })();
  return inflightLink;
}

async function request(payload: Record<string, unknown>, opts?: { timeoutMs?: number; bulk?: boolean }): Promise<PeerReply> {
  if (!snap.enabled) return { ok: false, error: "disabled" };
  if (snap.transport !== "phoneix") return { ok: false, error: "notpaired" };
  try {
    const r = await ViolaSync.peerRequest({ data: JSON.stringify(payload), timeoutMs: opts?.timeoutMs ?? 8000, bulk: !!opts?.bulk });
    return r.ok ? parseReply(r.data) : { ok: false, error: r.error || "failed" };
  } catch {
    return { ok: false, error: "unavailable" };
  }
}

/** Uygulama açılırken bir kez çağrılır (main.tsx). */
export function initPresence(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  connectPeer({ peer: "pc", request, recheck: () => void refreshLink() });
  void refreshPresence().then(refreshLink);
  void refreshSyncState();
  void ViolaSync.addListener("peerPresence", (e) => {
    const p = e?.presence ?? null;
    if (p && snap.enabled) {
      // Mesaj geldiyse bilgisayar çevrimiçidir; yoklama beklenmez.
      if (!snap.link?.pcOnline) {
        const via = snap.link?.via === "tailscale" ? "tailscale" : "lan";
        update({ transport: "phoneix", link: { pcOnline: true, via, metered: snap.link?.metered ?? false, fileSend: snap.link?.fileSend ?? false } });
      } else update({ transport: "phoneix" });
      acceptPresence(p);
    } else {
      acceptPresence(null);
      void refreshPresence();
    }
  }).catch(() => {});
  void ViolaSync.addListener("phoneixPaired", () => {
    void refreshPresence().then(refreshLink);
  }).catch(() => {});
  void ViolaSync.addListener("pcStreamError", (e) => notice(peerErrorText(e.error, "pc"))).catch(() => {});
  setInterval(() => {
    if (!document.hidden && snap.transport === "phoneix") void refreshLink();
  }, LINK_POLL_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    void refreshPresence().then(refreshLink);
  });
}

/** "Cihazlar arası oynatma" ayarı (SharedPreferences viola.devices.presence, varsayılan açık). */
export function usePresenceEnabled(): [boolean, (v: boolean) => void] {
  const on = useSyncExternalStore(subscribe, () => snap.enabled);
  const setOn = useCallback((v: boolean) => {
    const next = !!v;
    update({ enabled: next });
    void ViolaSync.setPresenceEnabled({ enabled: next })
      .then((r) => {
        if (typeof r?.enabled === "boolean") update({ enabled: r.enabled });
        if (next) void refreshPresence();
      })
      .catch(() => {
        /* eklenti yok (tarayıcı) */
      });
  }, []);
  return [on, setOn];
}

/** Phoneix köprüsünün bağlantı bilgisi (bilgisayar çevrimiçi mi, yerel ağ mı, mobil veri mi); bilinmiyorsa null. */
export function usePeerLink(): PeerLink | null {
  return useSyncExternalStore(subscribe, () => snap.link);
}
