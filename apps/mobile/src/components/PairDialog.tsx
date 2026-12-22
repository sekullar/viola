import { useEffect, useState } from "react";
import { confirmPair, onPairRequest, type PairPreview } from "../player/syncClient";
import { useTrackMenu } from "./TrackMenu";

type PairDialogProps = {
  preview: PairPreview | null;
  onClose: () => void;
  onPaired?: () => void;
};

export function PairDialog({ preview, onClose, onPaired }: PairDialogProps) {
  const { toast } = useTrackMenu();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setBusy(false);
  }, [preview?.uri]);

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview, busy, onClose]);

  if (!preview) return null;

  const addresses = preview.hosts
    .map((h) => (preview.port ? `${h}:${preview.port}` : h))
    .join(" · ");

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    const res = await confirmPair(preview.uri);
    setBusy(false);
    if (res.ok) {
      toast("Eşleşti");
      onPaired?.();
      onClose();
    } else {
      setError(res.error || "Eşleşme başarısız");
    }
  };

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center p-5">
      <button
        type="button"
        aria-label="Kapat"
        disabled={busy}
        onClick={onClose}
        className="viola-fade-in absolute inset-0 cursor-default bg-black/65"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bilgisayarla eşleş"
        className="viola-fade-in relative w-full max-w-sm rounded-viola-card border border-viola-border bg-viola-surface-2 p-5 shadow-2xl shadow-black/70"
      >
        <p className="text-[16px] font-semibold leading-snug text-viola-text">
          &apos;{preview.name}&apos; bilgisayarıyla eşleşilsin mi?
        </p>

        {addresses && (
          <p className="mt-1.5 break-all text-xs text-viola-dim">{addresses}</p>
        )}

        {error && <p className="mt-3 text-xs text-red-400">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="viola-press min-h-11 rounded-viola-control bg-viola-bg px-4 text-sm font-semibold text-viola-muted disabled:opacity-45"
          >
            Vazgeç
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleConfirm()}
            className="viola-press min-h-11 rounded-viola-control bg-viola-primary px-5 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Eşleşiliyor…" : "Eşleş"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Derin bağlantı veya Phoneix bildirimiyle gelen eşleşme isteklerini uygulamanın her yerinde gösterir. */
export function GlobalPairDialog() {
  const [pending, setPending] = useState<PairPreview | null>(null);

  useEffect(() => onPairRequest(setPending), []);

  return <PairDialog preview={pending} onClose={() => setPending(null)} />;
}
