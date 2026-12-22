import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDownIcon, CloseIcon, ListIcon, SearchIcon } from "@viola/ui";
import { TrackArt } from "../components/TrackArt";
import { TrackRow } from "../components/TrackRow";
import { usePlayer } from "../player/PlayerProvider";

/** Türkçe karakterleri ve büyük/küçük harfi yok sayan arama anahtarı ("İ", "ı", "ş" … → ascii). */
const fold = (s: string) =>
  s
    .toLocaleLowerCase("tr")
    .replace(/ı/g, "i")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

/** Arama: şarkı (başlık, sanatçı, albüm) ve playlist adlarında. Bir şarkıya dokununca sonuç listesi kuyruk olur. */
export function Search() {
  const navigate = useNavigate();
  const { library, playlists, current, playList } = usePlayer();
  const [q, setQ] = useState("");

  const index = useMemo(() => library.map((t) => ({ t, key: fold(`${t.title} ${t.artist} ${t.album ?? ""}`) })), [library]);
  const words = useMemo(() => fold(q).split(/\s+/).filter(Boolean), [q]);
  const songs = useMemo(
    () => (words.length === 0 ? [] : index.filter(({ key }) => words.every((w) => key.includes(w))).map(({ t }) => t).slice(0, 100)),
    [index, words],
  );
  const lists = useMemo(
    () => (words.length === 0 ? [] : playlists.filter((p) => words.every((w) => fold(p.name).includes(w)))),
    [playlists, words],
  );

  return (
    <div className="flex flex-col px-5 pb-8 pt-[calc(var(--viola-safe-top)+1rem)]">
      <header className="mb-4 flex items-center gap-2">
        <button aria-label="Geri" onClick={() => navigate(-1)} className="viola-press -ml-2 p-2 text-viola-muted">
          <ChevronDownIcon width={28} height={28} className="rotate-90" />
        </button>
        <div className="relative min-w-0 flex-1">
          <SearchIcon width={18} height={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-viola-muted" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Şarkı, sanatçı veya playlist ara"
            enterKeyHint="search"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="w-full rounded-full border border-viola-border bg-viola-surface py-3 pl-11 pr-11 text-[15px] outline-none focus:border-viola-primary"
          />
          {q && (
            <button aria-label="Temizle" onClick={() => setQ("")} className="viola-press absolute right-2 top-1/2 -translate-y-1/2 p-2 text-viola-muted">
              <CloseIcon width={16} height={16} />
            </button>
          )}
        </div>
      </header>

      {words.length === 0 && <p className="py-10 text-center text-sm text-viola-muted">Telefondaki {library.length} şarkı içinde ara.</p>}
      {words.length > 0 && songs.length === 0 && lists.length === 0 && (
        <p className="py-10 text-center text-sm text-viola-muted">"{q}" için sonuç yok.</p>
      )}

      {lists.length > 0 && (
        <section className="mb-4">
          <h2 className="mb-1 font-display text-lg font-bold">Playlistler</h2>
          {lists.map((p) => (
            <button
              key={p.name}
              onClick={() => navigate(`/playlist/${encodeURIComponent(p.name)}`)}
              className="viola-press flex w-full items-center gap-3 rounded-viola-card py-2.5 text-left"
            >
              {p.tracks[0] ? (
                <TrackArt uri={p.tracks[0].uri} />
              ) : (
                <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-viola-surface-2">
                  <ListIcon width={20} height={20} className="text-viola-muted" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold">{p.name}</p>
                <p className="text-xs text-viola-muted">{p.tracks.length} şarkı</p>
              </div>
            </button>
          ))}
        </section>
      )}

      {songs.length > 0 && (
        <section>
          <h2 className="mb-1 font-display text-lg font-bold">Şarkılar</h2>
          <ul className="flex flex-col">
            {songs.map((t, i) => (
              <TrackRow key={t.id} track={t} active={current?.id === t.id} onPlay={() => playList(songs, i)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
