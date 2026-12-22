import { useMemo, useState } from "react";
import { CloseIcon, PlayIcon, SearchIcon, ShuffleIcon } from "@viola/ui";
import { usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import { TrackTable } from "../components/TrackTable";
import { FolderPlusIcon, RefreshIcon } from "../icons";
import { useMusicFolders } from "../useMusicFolders";

function shuffled<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function formatTotalMinutes(totalMs: number): string {
  const mins = Math.round(totalMs / 60000);
  if (mins < 60) return `${mins} dk`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${h} sa ${rem} dk` : `${h} sa`;
}

export function DesktopLocal() {
  const { library, status, playTrack, playList } = usePlayer();
  const { busy, scanning, addFolder, triggerRescan } = useMusicFolders();
  const [filter, setFilter] = useState("");

  const filtered = useMemo(() => {
    const q = filter.trim().toLocaleLowerCase("tr");
    if (!q) return library;
    return library.filter(
      (t) =>
        t.title.toLocaleLowerCase("tr").includes(q) ||
        t.artist.toLocaleLowerCase("tr").includes(q) ||
        (t.album ?? "").toLocaleLowerCase("tr").includes(q),
    );
  }, [library, filter]);

  const totalMs = useMemo(() => library.reduce((sum, t) => sum + (t.durationMs || 0), 0), [library]);

  const metaLine =
    scanning || status === "loading"
      ? "Taranıyor…"
      : status === "ready"
        ? library.length > 0
          ? `${library.length} şarkı · ${formatTotalMinutes(totalMs)}`
          : "0 şarkı"
        : null;

  return (
    <div className="viola-page mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-6 pb-12 pt-7 lg:px-9">
      <header className="flex flex-col justify-between gap-4 border-b border-white/[0.06] pb-5 md:flex-row md:items-end">
        <div>
          <h1 className="font-display text-[26px] font-bold tracking-[-0.025em] text-viola-text">
            Yerel
          </h1>
          {metaLine && (
            <p className="viola-tabular mt-1 text-[13px] text-[#8c8a96]">{metaLine}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {library.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => playList(filtered, 0)}
                disabled={filtered.length === 0}
                className="viola-press-soft flex h-9 items-center gap-2 rounded-lg bg-viola-primary px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#b10ec7] disabled:opacity-40"
              >
                <PlayIcon width={14} height={14} />
                <span>Oynat</span>
              </button>
              <button
                type="button"
                onClick={() => playList(shuffled(filtered), 0)}
                disabled={filtered.length === 0}
                className="viola-press flex h-9 items-center gap-2 rounded-lg border border-white/[0.09] bg-white/[0.04] px-3.5 text-[13px] font-medium text-viola-text transition-colors hover:bg-white/[0.08] disabled:opacity-40"
              >
                <ShuffleIcon width={14} height={14} />
                <span>Karışık</span>
              </button>
            </>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => void addFolder()}
            className="viola-press flex h-9 items-center gap-2 rounded-lg border border-white/[0.09] bg-transparent px-3.5 text-[13px] font-medium text-[#c5c3ce] transition-colors hover:border-white/[0.16] hover:text-white disabled:opacity-45"
          >
            <FolderPlusIcon width={15} height={15} />
            <span>Klasör ekle</span>
          </button>

          <button
            type="button"
            disabled={scanning}
            onClick={triggerRescan}
            className="viola-press flex h-9 items-center gap-2 rounded-lg border border-white/[0.09] bg-transparent px-3.5 text-[13px] font-medium text-[#c5c3ce] transition-colors hover:border-white/[0.16] hover:text-white disabled:opacity-45"
          >
            <RefreshIcon width={14} height={14} />
            <span>Yeniden tara</span>
          </button>
        </div>
      </header>

      {status === "ready" && library.length > 0 && (
        <div className="relative max-w-[300px]">
          <SearchIcon
            width={14}
            height={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#72717b]"
          />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Süz…"
            className="h-9 w-full rounded-lg border border-white/[0.08] bg-[#16161a] pl-8 pr-8 text-[13px] text-viola-text placeholder:text-[#72717b] focus:border-viola-primary focus:outline-none"
          />
          {filter && (
            <button
              type="button"
              aria-label="Süzgeci temizle"
              onClick={() => setFilter("")}
              className="viola-press absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-[#8c8a96] hover:text-white"
            >
              <CloseIcon width={13} height={13} />
            </button>
          )}
        </div>
      )}

      {status === "loading" && (
        <div className="py-16 text-center text-[13.5px] text-[#7e7d87]">Taranıyor…</div>
      )}

      {status === "denied" && (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <p className="text-[14px] text-[#b4b2bc]">Ses dosyalarına erişim yok</p>
          <button
            type="button"
            onClick={triggerRescan}
            className="viola-press h-9 rounded-lg bg-viola-primary px-4 text-[13px] font-semibold text-white"
          >
            Yeniden dene
          </button>
        </div>
      )}

      {status === "unavailable" && (
        <div className="py-16 text-center text-[14px] text-[#7e7d87]">Tarayıcı kullanılamıyor</div>
      )}

      {status === "ready" && library.length === 0 && (
        <div className="flex flex-col items-center gap-3.5 py-16 text-center">
          <p className="text-[14px] text-[#96949f]">Müzik bulunamadı</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void addFolder()}
              className="viola-press-soft flex h-9 items-center gap-2 rounded-lg bg-viola-primary px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#b10ec7] disabled:opacity-45"
            >
              <FolderPlusIcon width={15} height={15} />
              <span>Klasör ekle</span>
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={triggerRescan}
              className="viola-press flex h-9 items-center gap-2 rounded-lg border border-white/[0.09] px-3.5 text-[13px] font-medium text-[#c5c3ce] hover:text-white disabled:opacity-45"
            >
              <RefreshIcon width={14} height={14} />
              <span>Yeniden tara</span>
            </button>
          </div>
        </div>
      )}

      {status === "ready" && library.length > 0 && filtered.length === 0 && (
        <div className="py-12 text-center text-[13.5px] text-[#7e7d87]">Eşleşen şarkı yok</div>
      )}

      {status === "ready" && filtered.length > 0 && (
        <TrackTable
          tracks={filtered}
          onPlay={(i) => {
            if (!filter.trim()) playTrack(i);
            else playList(filtered, i);
          }}
        />
      )}
    </div>
  );
}
