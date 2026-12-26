import { registerPlugin } from "@capacitor/core";
import { useSyncExternalStore } from "react";
import { applyRemoteSnapshot, getSyncSnapshot, onLocalChange } from "./userData";

/**
 * Telefon ↔ bilgisayar eşitleme istemcisi (SYNC_PROTOCOL.md). Ağ ve şifreleme Android tarafında (ViolaSyncPlugin),
 * birleştirme mantığı burada (userData / sync/merge.ts). Bağlantıyı her zaman telefon başlatır.
 */
/** Bilgisayarın son durum mesajı (alanlar PRESENCE_SPEC.md; çözümleme player/remote/logic.ts) + alındığı an. */
export type RawPeerPresence = Record<string, unknown> & { receivedAt: number };

interface ViolaSyncPlugin {
  getStatus(): Promise<{ paired: boolean; transport?: "lan" | "phoneix" | ""; pcName?: string; port?: number; hosts?: string[]; lastSyncAt: number; lastError: string }>;
  phoneixRegister(opts?: { interactive?: boolean }): Promise<{ installed: boolean; allowed?: boolean; pending?: boolean; error?: string }>;
  addListener(event: "phoneixPaired", cb: (e: { name: string }) => void): Promise<{ remove: () => Promise<void> }>;
  addListener(event: "peerPresence", cb: (e: { presence: RawPeerPresence | null }) => void): Promise<{ remove: () => Promise<void> }>;
  pairPreview(opts: { uri: string }): Promise<{ ok: boolean; name?: string; hosts?: string[]; port?: number; error?: string }>;
  pairConfirm(opts: { uri: string }): Promise<{ ok: boolean; name?: string; error?: string }>;
  unpair(): Promise<void>;
  sync(opts: { snapshot: string }): Promise<{ ok: boolean; snapshot?: string; changed?: boolean; error?: string }>;
  takePairUri(): Promise<{ uri: string }>;
  linkStatus(): Promise<{ installed: boolean; pcOnline: boolean; via: "lan" | "tailscale" | "offline"; metered: boolean; fileSend: boolean }>;
  filesSend(opts: { uris: string[] }): Promise<{ ok: boolean; batch?: string; error?: string }>;
  filesStatus(): Promise<FileTransferStatus>;
  filesCancel(): Promise<{ ok: boolean }>;
  presenceGet(): Promise<{ enabled: boolean; transport?: "lan" | "phoneix" | ""; presence: RawPeerPresence | null }>;
  setPresenceEnabled(opts: { enabled: boolean }): Promise<{ enabled: boolean }>;
  /** "Bilgisayardan akış" ayarı; `enabled` verilmezse yalnız okur. */
  pcStream(opts?: { enabled?: boolean }): Promise<{ enabled: boolean }>;
  /** Çalan akış şarkısı bilgisayardan alınamadı. */
  addListener(event: "pcStreamError", cb: (e: { error: string }) => void): Promise<{ remove: () => Promise<void> }>;
  /** `cmd` / `handoff` isteğini (JSON metin) yollar ve yanıtı bekler. bulk: büyük yanıt; kumanda komutlarını bekletmez. */
  peerRequest(opts: { data: string; timeoutMs: number; bulk: boolean }): Promise<{ ok: boolean; data?: string; error?: string }>;
}
/** Bilgisayara müzik aktarımının durumu (Phoneix yürütür). none: etkin aktarım yok. */
export type FileTransferStatus = {
  state: "none" | "running" | "waiting" | "done" | "error" | "cancelled";
  /** waiting iken: "lan" (Wi-Fi bekleniyor) ya da "pc" (bilgisayar yok). */
  reason?: string;
  total?: number;
  done?: number;
  skipped?: number;
  failed?: number;
  bytesTotal?: number;
  bytesSent?: number;
  current?: string;
  lastError?: string;
};
export const ViolaSync = registerPlugin<ViolaSyncPlugin>("ViolaSync");

export type SyncState = {
  paired: boolean;
  /** Eşitlemenin taşıyıcısı: "phoneix" (Phoneix köprüsü), "lan" (QR ile yerel ağ) ya da boş. */
  transport: "lan" | "phoneix" | "";
  pcName: string;
  syncing: boolean;
  /** Son başarılı eşitleme (epoch ms), yoksa 0. */
  lastSyncAt: number;
  /** Son hata (Türkçe kısa metin), yoksa boş. */
  lastError: string;
};

let state: SyncState = { paired: false, transport: "", pcName: "", syncing: false, lastSyncAt: 0, lastError: "" };
const subs = new Set<() => void>();
function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
/** Arayüz için eşitleme durumu (eşleşmiş mi, ne zaman eşitlendi, hata). */
export const useSyncState = (): SyncState => useSyncExternalStore(subscribe, () => state);

/** Eşleşme durumunu yerelden yeniler (Ayarlar açılırken ve eşleşme/ayrılma sonrası çağır). */
export async function refreshSyncState(): Promise<SyncState> {
  try {
    const s = await ViolaSync.getStatus();
    set({ paired: s.paired, transport: s.transport ?? "", pcName: s.pcName ?? "", lastSyncAt: s.lastSyncAt, lastError: s.lastError });
  } catch {
    /* eklenti yok (tarayıcı): eşleşmemiş say */
  }
  return state;
}

let inflight: Promise<{ ok: boolean; error?: string; changed?: boolean }> | null = null;
/** Şimdi eşitle. Eşleşmemişse { ok:false, error:"notpaired" }. Aynı anda tek eşitleme çalışır. */
export function syncNow(): Promise<{ ok: boolean; error?: string; changed?: boolean }> {
  if (inflight) return inflight;
  set({ syncing: true });
  inflight = (async () => {
    try {
      const r = await ViolaSync.sync({ snapshot: getSyncSnapshot() });
      if (!r.ok) {
        if (r.error === "notpaired") set({ paired: false });
        else set({ lastError: r.error ?? "Eşitleme başarısız" });
        return { ok: false, error: r.error };
      }
      const applied = r.snapshot ? applyRemoteSnapshot(r.snapshot) : { ok: true, changed: false };
      if (!applied.ok) {
        set({ lastError: "Bilgisayarın verisi okunamadı" });
        return { ok: false, error: "Bilgisayarın verisi okunamadı" };
      }
      set({ paired: true, lastSyncAt: Date.now(), lastError: "" });
      return { ok: true, changed: applied.changed };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Eşitleme başarısız";
      set({ lastError: msg });
      return { ok: false, error: msg };
    } finally {
      inflight = null;
      set({ syncing: false });
    }
  })();
  return inflight;
}

export type PairPreview = { name: string; hosts: string[]; port: number; uri: string };

/** Bekleyen eşleşme isteği (kamera/QR ya da Phoneix bildirimi) varsa önizlemesini verir; yoksa null. */
export async function takePendingPair(): Promise<PairPreview | null> {
  try {
    const { uri } = await ViolaSync.takePairUri();
    if (!uri) return null;
    return await previewPair(uri);
  } catch {
    return null;
  }
}

/** Yapıştırılan ya da okunan viola://pair?... bağlantısını çözer; geçersizse null. Kullanıcıya bilgisayar adı ve adres gösterilmeli. */
export async function previewPair(uri: string): Promise<PairPreview | null> {
  try {
    const r = await ViolaSync.pairPreview({ uri: uri.trim() });
    return r.ok && r.name ? { name: r.name, hosts: r.hosts ?? [], port: r.port ?? 0, uri: uri.trim() } : null;
  } catch {
    return null;
  }
}

/** Kullanıcı onayladı: eşleşir ve ilk eşitlemeyi yapar. */
export async function confirmPair(uri: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await ViolaSync.pairConfirm({ uri });
    if (!r.ok) return { ok: false, error: r.error ?? "Eşleşme başarısız" };
    await refreshSyncState();
    void syncNow();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Eşleşme başarısız" };
  }
}

export async function unpair(): Promise<void> {
  try {
    await ViolaSync.unpair();
  } finally {
    await refreshSyncState();
  }
}

/** Eşleşme isteği geldiğinde (derin bağlantı) çağrılır; abonelikten çıkış işlevi döner. */
export function onPairRequest(cb: (p: PairPreview) => void): () => void {
  const check = () => void takePendingPair().then((p) => p && cb(p));
  window.addEventListener("violapair", check);
  check(); // uygulama bir bağlantıyla açıldıysa
  return () => window.removeEventListener("violapair", check);
}

/**
 * Phoneix köprüsüne kaydolur. interactive=true: kullanıcı "Phoneix ile eşleştir" dedi, Phoneix'te izin bildirimi çıkar.
 * Dönen: Phoneix köprüsü var mı (installed), izinli mi (allowed), izin bekleniyor mu (pending).
 */
export async function registerWithPhoneix(interactive = false): Promise<{ installed: boolean; allowed: boolean; pending: boolean; error?: string }> {
  try {
    const r = await ViolaSync.phoneixRegister({ interactive });
    return { installed: r.installed, allowed: !!r.allowed, pending: !!r.pending, error: r.error };
  } catch {
    return { installed: false, allowed: false, pending: false };
  }
}

let started = false;
let failedUntil = 0;
/**
 * Otomatik eşitleme (yalnızca eşleşmişse çalışır): açılışta, uygulama öne gelince, yerel değişiklikten 5 sn sonra
 * ve uygulama açıkken 5 dakikada bir. Başarısız denemeden sonra 60 sn beklenir (pil/ağ).
 */
export function startAutoSync(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const run = async () => {
    if (Date.now() < failedUntil || document.hidden) return;
    if (!state.paired) await refreshSyncState();
    if (!state.paired) return;
    const r = await syncNow();
    if (!r.ok && r.error !== "notpaired") failedUntil = Date.now() + 60_000;
  };
  // Phoneix köprüsü: açılışta sessizce kaydol (Phoneix bu uygulamayı tanısın); bilgisayar eşleştirince hemen eşitle
  void registerWithPhoneix(false);
  void ViolaSync.addListener("phoneixPaired", () => {
    void refreshSyncState().then(() => syncNow());
  }).catch(() => {});
  let debounce: ReturnType<typeof setTimeout> | undefined;
  onLocalChange(() => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void run(), 5000);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) setTimeout(() => void run(), 1000);
  });
  setInterval(() => void run(), 5 * 60_000);
  setTimeout(() => void run(), 3000);
}
