import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Switch } from "@viola/ui";
import {
  cancelPairing,
  getPhoneixStatus,
  getSyncStatus,
  enableViaPhoneix,
  setAutoPhoneix,
  startPairing,
  subscribeSyncStatus,
  unpair,
  type SyncStatus,
} from "../../sync-desktop";
import { usePresenceEnabled } from "../../presence-desktop";
import { useTrackMenu } from "../../../../mobile/src/components/TrackMenu";

const EMPTY_STATUS: SyncStatus = {
  paired: false,
  listening: false,
  hosts: [],
  pairing: false,
  autoPhoneix: false,
};

function formatRelativeTime(ts: number, now: number): string {
  const diff = Math.max(0, now - ts);
  if (diff < 45_000) return "Az önce";
  if (diff < 3_600_000) return `${Math.max(1, Math.floor(diff / 60_000))} dk önce`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} sa önce`;
  const days = Math.floor(diff / 86_400_000);
  if (days < 7) return `${days} gün önce`;
  return new Date(ts).toLocaleDateString("tr-TR");
}

function QrCanvas({ uri }: { uri: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    void QRCode.toCanvas(canvas, uri, {
      width: 220,
      margin: 4,
      color: { dark: "#000000", light: "#ffffff" },
      errorCorrectionLevel: "M",
    }).catch(() => {});
  }, [uri]);

  return (
    <div className="inline-flex rounded-xl bg-white p-1.5">
      <canvas
        ref={canvasRef}
        width={220}
        height={220}
        aria-label="Eşleşme QR kodu"
        className="block h-[220px] w-[220px]"
        style={{ imageRendering: "pixelated" }}
      />
    </div>
  );
}

export function PhoneSyncSection() {
  const { toast } = useTrackMenu();
  const [presenceEnabled, setPresenceEnabled] = usePresenceEnabled();
  const [status, setStatus] = useState<SyncStatus>(EMPTY_STATUS);
  const [pairUri, setPairUri] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [justPaired, setJustPaired] = useState(false);
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [phoneix, setPhoneix] = useState<{ available: boolean; paired: boolean; phone?: string }>({
    available: false,
    paired: false,
  });
  const [sendingPhoneix, setSendingPhoneix] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const pairingSessionRef = useRef(false);

  const applyStatus = (next: SyncStatus) => {
    setStatus(next);
    if (pairingSessionRef.current && (next.paired || !next.pairing)) {
      pairingSessionRef.current = false;
      setPairUri(null);
      if (next.paired) {
        setJustPaired(true);
        toast("Eşleşti");
      }
    }
    if (!next.paired) {
      setConfirmUnpair(false);
    }
  };

  useEffect(() => {
    let active = true;
    void getSyncStatus()
      .then((s) => {
        if (active) setStatus(s);
      })
      .catch(() => {});
    void getPhoneixStatus()
      .then((p) => {
        if (active) setPhoneix(p);
      })
      .catch(() => {});
    const unsub = subscribeSyncStatus((next) => {
      if (active) applyStatus(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // 5 dk eşleşme zaman aşımı dolduğunda QR otomatik kapansın.
  useEffect(() => {
    if (!pairUri) return;
    const id = setInterval(() => {
      void getSyncStatus()
        .then((next) => applyStatus(next))
        .catch(() => {});
    }, 5000);
    return () => clearInterval(id);
  }, [pairUri]);

  // Göreli zaman metnini canlı tut.
  useEffect(() => {
    if (!(status.paired || status.viaPhoneix) || !status.lastSyncAt) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [status.paired, status.viaPhoneix, status.lastSyncAt]);

  const handleStartPairing = async () => {
    setError(null);
    setJustPaired(false);
    setStarting(true);
    try {
      const { uri } = await startPairing();
      pairingSessionRef.current = true;
      setPairUri(uri);
      setCopied(false);
      const next = await getSyncStatus().catch(() => null);
      if (next) setStatus(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Eşleşme başlatılamadı");
    } finally {
      setStarting(false);
    }
  };

  const handleCancelPairing = async () => {
    pairingSessionRef.current = false;
    setPairUri(null);
    setError(null);
    try {
      await cancelPairing();
      const next = await getSyncStatus().catch(() => null);
      if (next) setStatus(next);
    } catch {
      /* yok say */
    }
  };

  const handleCopyUri = async () => {
    if (!pairUri) return;
    try {
      await navigator.clipboard.writeText(pairUri);
      setCopied(true);
      toast("Bağlantı kopyalandı");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("Kopyalanamadı");
    }
  };

  const handleUnpair = async () => {
    setConfirmUnpair(false);
    setJustPaired(false);
    try {
      await unpair();
      const next = await getSyncStatus().catch(() => null);
      if (next) setStatus(next);
      toast("Eşleşme kaldırıldı");
    } catch {
      toast("Eşleşme kaldırılamadı");
    }
  };

  const handleToggleAutoPhoneix = async (on: boolean) => {
    setStatus((prev) => ({ ...prev, autoPhoneix: on }));
    try {
      await setAutoPhoneix(on);
    } catch {
      setStatus((prev) => ({ ...prev, autoPhoneix: !on }));
    }
  };

  const handlePairViaPhoneix = async () => {
    setSendingPhoneix(true);
    try {
      const r = await enableViaPhoneix();
      if (r.error) toast(r.error);
      else if (r.allowed === true) toast("Phoneix ile eşleşti");
      else if (r.allowed === false) toast("Telefonda izin verilmedi");
      else toast("Telefonda Phoneix bildirimine dokunup izin ver");
      const next = await getSyncStatus().catch(() => null);
      if (next) setStatus(next);
    } catch {
      toast("Phoneix ile eşleşilemedi");
    } finally {
      setSendingPhoneix(false);
    }
  };

  const viaPhoneix = !!status.viaPhoneix || status.transport === "phoneix";
  const linked = status.paired || viaPhoneix;
  const peerName = status.phoneName ?? (viaPhoneix ? phoneix.phone : undefined) ?? "Telefon";
  const statusSummary = status.phoneixPending
    ? "Telefonda izin bekleniyor"
    : linked
      ? status.lastSyncAt
        ? `${peerName}${viaPhoneix ? " · Phoneix" : ""} · Son eşitleme: ${formatRelativeTime(status.lastSyncAt, now)}`
        : justPaired
          ? `Eşleşti · ${peerName}${viaPhoneix ? " · Phoneix" : ""}`
          : `${peerName}${viaPhoneix ? " · Phoneix" : ""} · Henüz eşitlenmedi`
      : "Eşleşmemiş";

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-display text-[15px] font-semibold text-viola-text">Telefon eşitleme</h2>
        {linked && !status.phoneixPending && (
          <span
            className={`text-[12.5px] ${
              justPaired ? "font-medium text-[#d55be6]" : "text-[#8c8a96]"
            }`}
          >
            Eşleşti
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13.5px] text-[#c7c5cf]">{statusSummary}</p>

        {!pairUri && (
          <div className="flex items-center gap-2">
            {linked ? (
              confirmUnpair ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmUnpair(false)}
                    className="viola-press h-8 rounded-lg border border-white/[0.1] px-3 text-[12.5px] font-medium text-[#a1a0aa] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
                  >
                    Vazgeç
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUnpair()}
                    className="viola-press h-8 rounded-lg bg-red-500/20 px-3 text-[12.5px] font-medium text-red-300 transition-colors hover:bg-red-500/30"
                  >
                    Kaldır
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmUnpair(true)}
                  className="viola-press h-9 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 text-[13px] font-medium text-[#c7c5cf] transition-colors hover:bg-white/[0.08] hover:text-red-300"
                >
                  Eşleşmeyi kaldır
                </button>
              )
            ) : (
              <button
                type="button"
                disabled={starting}
                onClick={() => void handleStartPairing()}
                className="viola-press h-9 rounded-lg bg-viola-primary px-3.5 text-[13px] font-medium text-white transition-opacity hover:opacity-95 disabled:opacity-50"
              >
                {starting ? "Hazırlanıyor…" : "Telefonu eşleştir"}
              </button>
            )}
          </div>
        )}
      </div>

      {error && <p className="text-[12.5px] text-red-400">{error}</p>}

      {pairUri && (
        <div className="flex flex-col items-start gap-3.5 border-t border-white/[0.06] pt-4">
          <QrCanvas uri={pairUri} />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyUri()}
              className="viola-press h-9 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 text-[13px] font-medium text-viola-text transition-colors hover:bg-white/[0.08]"
            >
              {copied ? "Kopyalandı" : "Bağlantıyı kopyala"}
            </button>
            <button
              type="button"
              onClick={() => void handleCancelPairing()}
              className="viola-press h-9 rounded-lg px-3.5 text-[13px] font-medium text-[#8c8a96] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
            >
              İptal
            </button>
          </div>

          <p className="text-[12.5px] text-[#8c8a96]">Telefon ve bilgisayar aynı ağda olmalı.</p>
        </div>
      )}

      {linked && (
        <div className="flex items-center justify-between gap-4 border-t border-white/[0.06] pt-4">
          <p className="text-[14px] font-medium text-viola-text">Cihazlar arası oynatma</p>
          <Switch
            label="Cihazlar arası oynatma"
            checked={presenceEnabled}
            onChange={setPresenceEnabled}
          />
        </div>
      )}

      {phoneix.available && (
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-4">
          <div className="flex items-center gap-3">
            <p className="text-[14px] font-medium text-viola-text">
              Phoneix bağlıyken otomatik eşleştir
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={sendingPhoneix}
              onClick={() => void handlePairViaPhoneix()}
              className="viola-press h-8 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 text-[12.5px] font-medium text-viola-text transition-colors hover:bg-white/[0.08] disabled:opacity-45"
            >
              {sendingPhoneix ? "Bağlanıyor…" : "Phoneix ile eşleştir"}
            </button>
            <Switch
              label="Phoneix bağlıyken otomatik eşleştir"
              checked={status.autoPhoneix}
              onChange={(v) => void handleToggleAutoPhoneix(v)}
            />
          </div>
        </div>
      )}
    </section>
  );
}
