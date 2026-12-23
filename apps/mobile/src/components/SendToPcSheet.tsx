import { useEffect, useMemo, useState } from "react";
import { usePlayer } from "../player/PlayerProvider";
import { blockText, closeSendToPc, sendErrorText, useCanSend, useFileTransfer, useSendToPcSheet } from "../player/pcTransfer";
import type { LocalTrack } from "../player/native";
import { useTrackMenu } from "./TrackMenu";

function mb(bytes: number): string {
  return bytes >= 1024 * 1024 * 1024 ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB` : `${Math.round(bytes / 1024 / 1024)} MB`;
}

/** Bilgisayara gönderilecek şarkıları seçtiren ve aktarımı gösteren tam ekran panel. */
export function SendToPcSheet() {
  const { open, preselect } = useSendToPcSheet();
  if (!open) return null;
  return <Panel key={preselect.map((t) => t.id).join(",")} preselect={preselect} />;
}

function Panel({ preselect }: { preselect: LocalTrack[] }) {
  const { library, playlists } = usePlayer();
  const { toast } = useTrackMenu();
  const { ok: canSend, block } = useCanSend();
  const { status, start, cancel } = useFileTransfer();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set(preselect.map((t) => t.id)));
  const [starting, setStarting] = useState(false);

  const active = status.state === "running" || status.state === "waiting";
  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () => (q ? library.filter((t) => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)) : library),
    [library, q],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeSendToPc();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const addMany = (tracks: LocalTrack[]) => setPicked((prev) => new Set([...prev, ...tracks.map((t) => t.id)]));
  const allVisiblePicked = visible.length > 0 && visible.every((t) => picked.has(t.id));

  const send = async () => {
    const tracks = library.filter((t) => picked.has(t.id));
    if (!tracks.length || starting) return;
    setStarting(true);
    const r = await start(tracks);
    setStarting(false);
    if (r.ok) setPicked(new Set());
    else toast(sendErrorText(r.error));
  };

  const total = status.total ?? 0;
  const frac = status.bytesTotal && status.bytesTotal > 0 ? Math.min(1, (status.bytesSent ?? 0) / status.bytesTotal) : total > 0 ? (status.done ?? 0) / total : 0;

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-viola-bg viola-page-right" role="dialog" aria-modal="true" aria-label="Bilgisayara gönder">
      <header className="flex items-center gap-3 px-4 pb-2 pt-[calc(var(--viola-safe-top,0px)+0.75rem)]">
        <button type="button" onClick={closeSendToPc} className="viola-press min-h-11 rounded-viola-control px-3 text-sm font-semibold text-viola-muted">
          Kapat
        </button>
        <h1 className="flex-1 text-center text-base font-semibold">Bilgisayara gönder</h1>
        <span className="w-[60px]" />
      </header>

      {(active || status.state === "done" || status.state === "error") && (
        <section className="mx-4 mb-2 rounded-viola-card border border-viola-primary/35 bg-[linear-gradient(120deg,rgba(158,0,179,0.22),rgba(158,0,179,0.08))] p-3.5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-semibold">
              {status.state === "done"
                ? "Gönderildi"
                : status.state === "error"
                  ? "Aktarım durdu"
                  : status.state === "waiting"
                    ? status.reason === "pc"
                      ? "Bilgisayar bekleniyor"
                      : "Wi-Fi bekleniyor"
                    : "Gönderiliyor"}
            </p>
            <span className="text-xs tabular-nums text-viola-muted">
              {status.done ?? 0}/{total}
              {status.bytesTotal ? ` · ${mb(status.bytesSent ?? 0)} / ${mb(status.bytesTotal)}` : ""}
            </span>
          </div>
          {status.current && active && <p className="mt-1 truncate text-xs text-[#cf9bd8]">{status.current}</p>}
          {(status.skipped ?? 0) > 0 && <p className="mt-1 text-xs text-viola-muted">{status.skipped} şarkı zaten bilgisayarda</p>}
          {(status.failed ?? 0) > 0 && <p className="mt-1 text-xs text-amber-400">{status.failed} şarkı gönderilemedi{status.lastError ? `: ${status.lastError}` : ""}</p>}
          <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full origin-left rounded-full bg-viola-primary" style={{ transform: `scaleX(${frac})`, transition: "transform 400ms linear" }} />
          </div>
          {status.state === "waiting" && status.reason !== "pc" && (
            <p className="mt-2 text-xs text-viola-muted">Wi-Fi gelince kaldığı yerden devam eder.</p>
          )}
          {active && (
            <button type="button" onClick={() => void cancel()} className="viola-press mt-2.5 min-h-11 rounded-viola-control bg-white/[0.08] px-4 text-sm font-semibold text-viola-text">
              İptal
            </button>
          )}
        </section>
      )}

      <div className="px-4 pb-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Şarkı ara"
          className="h-11 w-full rounded-viola-control bg-viola-surface px-4 text-sm outline-none placeholder:text-viola-dim"
        />
        <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => (allVisiblePicked ? setPicked((p) => new Set([...p].filter((id) => !visible.some((t) => t.id === id)))) : addMany(visible))}
            className="viola-press shrink-0 rounded-full bg-viola-surface px-3.5 py-1.5 text-xs font-semibold text-viola-text"
          >
            {allVisiblePicked ? "Görünenleri bırak" : q ? "Görünenleri seç" : "Hepsini seç"}
          </button>
          {playlists
            .filter((p) => p.tracks.length > 0)
            .map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => addMany(p.tracks)}
                className="viola-press shrink-0 rounded-full bg-viola-surface px-3.5 py-1.5 text-xs font-semibold text-viola-muted"
              >
                + {p.name}
              </button>
            ))}
        </div>
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto px-2">
        {visible.map((t) => {
          const on = picked.has(t.id);
          return (
            <li key={t.id}>
              <button type="button" onClick={() => toggle(t.id)} className="viola-press flex w-full items-center gap-3 rounded-viola-control px-2.5 py-2 text-left">
                <span
                  aria-hidden
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[12px] ${on ? "border-viola-primary bg-viola-primary text-white" : "border-white/25"}`}
                >
                  {on ? "✓" : ""}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-medium">{t.title}</span>
                  <span className="block truncate text-xs text-viola-muted">{t.artist}</span>
                </span>
              </button>
            </li>
          );
        })}
        {visible.length === 0 && <li className="p-6 text-center text-sm text-viola-muted">Şarkı bulunamadı</li>}
      </ul>

      <footer className="border-t border-viola-border bg-viola-bg px-4 pb-[calc(var(--viola-safe-bottom,0px)+0.75rem)] pt-3">
        {!canSend && <p className="mb-2 text-center text-xs text-amber-400">{blockText[block]}</p>}
        <button
          type="button"
          disabled={!canSend || picked.size === 0 || starting || active}
          onClick={() => void send()}
          className="viola-press h-12 w-full rounded-full bg-viola-primary text-[15px] font-semibold text-white disabled:opacity-45"
        >
          {active ? "Aktarım sürüyor" : picked.size ? `${picked.size} şarkıyı gönder` : "Şarkı seç"}
        </button>
      </footer>
    </div>
  );
}
