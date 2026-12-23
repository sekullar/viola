import { useEffect, useState } from "react";
import { Switch } from "@viola/ui";
import { usePresenceEnabled } from "../player/presence";
import { openSendToPc } from "../player/pcTransfer";
import {
  previewPair,
  refreshSyncState,
  syncNow,
  unpair,
  useSyncState,
  type PairPreview,
} from "../player/syncClient";
import { PairDialog } from "./PairDialog";
import { useTrackMenu } from "./TrackMenu";

function formatRelativeTime(ts: number, now: number): string {
  const diff = Math.max(0, now - ts);
  if (diff < 45_000) return "Az önce";
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))} dk önce`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} sa önce`;
  const days = Math.floor(diff / 86_400_000);
  if (days < 7) return `${days} gün önce`;
  return new Date(ts).toLocaleDateString("tr-TR");
}

export function SyncCard() {
  const sync = useSyncState();
  const { toast } = useTrackMenu();
  const [presenceEnabled, setPresenceEnabled] = usePresenceEnabled();

  const [pasteOpen, setPasteOpen] = useState(false);
  const [uri, setUri] = useState("");
  const [uriError, setUriError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [preview, setPreview] = useState<PairPreview | null>(null);
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    void refreshSyncState();
  }, []);

  useEffect(() => {
    if (!sync.paired || !sync.lastSyncAt) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [sync.paired, sync.lastSyncAt]);

  useEffect(() => {
    if (!sync.paired) setConfirmUnpair(false);
  }, [sync.paired]);

  const handlePaste = async () => {
    setUriError(null);
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setUriError("Pano boş");
        return;
      }
      setUri(text);
    } catch {
      setUriError("Pano okunamadı");
    }
  };

  const handlePreview = async () => {
    const trimmed = uri.trim();
    if (!trimmed) {
      setUriError("Bağlantı geçersiz");
      return;
    }
    setChecking(true);
    setUriError(null);
    const p = await previewPair(trimmed);
    setChecking(false);
    if (!p) {
      setUriError("Bağlantı geçersiz");
      return;
    }
    setPreview(p);
  };

  const handleSyncNow = async () => {
    const res = await syncNow();
    if (res.ok) {
      toast(res.changed ? "Eşitlendi" : "Güncel");
    } else {
      toast(res.error && res.error !== "notpaired" ? res.error : "Eşitleme başarısız");
    }
  };

  const handleUnpair = async () => {
    setConfirmUnpair(false);
    await unpair();
    toast("Eşleşme kaldırıldı");
  };

  return (
    <>
      <section className="mt-4 rounded-viola-card border border-viola-border bg-viola-surface p-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="font-medium">Bilgisayarla eşitle</p>
          <span className="text-xs text-viola-dim">
            {sync.paired ? "Eşleşti" : "Eşleşmemiş"}
          </span>
        </div>

        {sync.paired ? (
          <>
            <p className="mt-1 text-xs text-viola-muted">
              {sync.pcName || "Bilgisayar"}
              {sync.transport === "phoneix" ? " · Phoneix" : ""} ·{" "}
              {sync.lastSyncAt > 0
                ? `Son eşitleme: ${formatRelativeTime(sync.lastSyncAt, now)}`
                : "Henüz eşitlenmedi"}
            </p>

            {sync.lastError && (
              <p className="mt-1.5 truncate text-xs text-amber-400" title={sync.lastError}>
                {sync.lastError}
              </p>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sync.syncing}
                onClick={() => void handleSyncNow()}
                className="viola-press min-h-11 rounded-viola-control bg-viola-primary px-4 text-sm font-semibold text-white disabled:opacity-50"
              >
                {sync.syncing ? "Eşitleniyor…" : "Şimdi eşitle"}
              </button>

              {sync.transport === "phoneix" && (
                <button
                  type="button"
                  onClick={() => openSendToPc()}
                  className="viola-press min-h-11 rounded-viola-control bg-viola-bg px-4 text-sm font-semibold text-viola-text"
                >
                  Müzik gönder
                </button>
              )}

              {confirmUnpair ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmUnpair(false)}
                    className="viola-press min-h-11 rounded-viola-control bg-viola-bg px-3.5 text-sm font-semibold text-viola-muted"
                  >
                    Vazgeç
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUnpair()}
                    className="viola-press min-h-11 rounded-viola-control bg-red-500/20 px-3.5 text-sm font-semibold text-red-300"
                  >
                    Kaldır
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmUnpair(true)}
                  className="viola-press min-h-11 rounded-viola-control bg-viola-bg px-4 text-sm font-semibold text-viola-muted"
                >
                  Eşleşmeyi kaldır
                </button>
              )}
            </div>

            <div className="mt-4 flex items-center justify-between gap-4 border-t border-viola-border pt-3.5">
              <p className="text-sm font-medium text-viola-text">Cihazlar arası oynatma</p>
              <Switch
                label="Cihazlar arası oynatma"
                checked={presenceEnabled}
                onChange={setPresenceEnabled}
              />
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-xs text-viola-dim">
              Bilgisayarda Viola &gt; Ayarlar &gt; Telefon eşitleme&apos;den QR göster, telefonun
              kamerasıyla okut.
            </p>

            {!pasteOpen ? (
              <button
                type="button"
                onClick={() => {
                  setPasteOpen(true);
                  setUriError(null);
                }}
                className="viola-press mt-3 min-h-11 rounded-viola-control bg-viola-primary px-4 text-sm font-semibold text-white"
              >
                Eşleştir
              </button>
            ) : (
              <div className="mt-3 flex flex-col gap-2.5">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={uri}
                    onChange={(e) => {
                      setUri(e.target.value);
                      if (uriError) setUriError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handlePreview();
                    }}
                    placeholder="viola://pair?..."
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="min-w-0 flex-1 rounded-viola-control border border-viola-border bg-viola-bg px-3 py-2.5 text-sm text-viola-text placeholder:text-viola-dim focus:border-viola-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handlePaste()}
                    className="viola-press min-h-11 shrink-0 rounded-viola-control bg-viola-bg px-3.5 text-sm font-semibold text-viola-muted"
                  >
                    Yapıştır
                  </button>
                </div>

                {uriError && <p className="text-xs text-red-400">{uriError}</p>}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={checking || !uri.trim()}
                    onClick={() => void handlePreview()}
                    className="viola-press min-h-11 rounded-viola-control bg-viola-primary px-4 text-sm font-semibold text-white disabled:opacity-45"
                  >
                    {checking ? "Kontrol ediliyor…" : "Devam"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPasteOpen(false);
                      setUri("");
                      setUriError(null);
                    }}
                    className="viola-press min-h-11 rounded-viola-control bg-viola-bg px-4 text-sm font-semibold text-viola-muted"
                  >
                    Vazgeç
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <PairDialog
        preview={preview}
        onClose={() => setPreview(null)}
        onPaired={() => {
          setPasteOpen(false);
          setUri("");
          setUriError(null);
        }}
      />
    </>
  );
}
