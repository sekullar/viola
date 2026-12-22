import { useNavigate } from "react-router-dom";
import { Button, ChevronDownIcon } from "@viola/ui";
import { TrackRow } from "../components/TrackRow";
import { usePlayer } from "../player/PlayerProvider";

/** Cihazdaki müzik klasörü: telefondaki tüm şarkılar maddelenir, dokununca çalar. */
export function Local() {
  const navigate = useNavigate();
  const { library, status, rescan, current, playTrack } = usePlayer();

  return (
    <div className="flex flex-col px-5 pb-8 pt-[calc(var(--viola-safe-top)+1rem)]">
      <header className="mb-2 flex items-center gap-2">
        <button aria-label="Geri" onClick={() => navigate(-1)} className="viola-press -ml-2 p-2 text-viola-muted">
          <ChevronDownIcon width={28} height={28} className="rotate-90" />
        </button>
        <h1 className="font-display text-2xl font-bold tracking-tight">Yerel klasör</h1>
      </header>
      <p className="mb-4 text-sm text-viola-dim">
        {status === "ready" ? `${library.length} şarkı · bu cihazdaki müzik` : "Bu cihazdaki müzik"}
      </p>

      {status === "loading" && <p className="py-10 text-center text-viola-muted">Müzikler taranıyor…</p>}

      {status === "denied" && (
        <div className="rounded-viola-card border border-viola-border bg-viola-surface p-5 text-center">
          <p className="mb-1 font-medium">Ses dosyalarına erişim gerekli</p>
          <p className="mb-4 text-sm text-viola-dim">Telefondaki şarkıları listelemek için izin vermen lazım.</p>
          <Button onClick={rescan}>İzin ver</Button>
        </div>
      )}

      {status === "unavailable" && (
        <p className="py-10 text-center text-viola-muted">Yerel müzik yalnızca telefon uygulamasında çalışır.</p>
      )}

      {status === "ready" && library.length === 0 && (
        <p className="py-10 text-center text-viola-muted">Bu cihazda müzik bulunamadı.</p>
      )}

      {status === "ready" && (
        <ul className="flex flex-col">
          {library.map((t, i) => (
            <TrackRow key={t.id} track={t} active={current?.id === t.id} onPlay={() => playTrack(i)} stagger={i < 14 ? i : undefined} />
          ))}
        </ul>
      )}
    </div>
  );
}
