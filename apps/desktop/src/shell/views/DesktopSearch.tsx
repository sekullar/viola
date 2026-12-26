import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CloseIcon, ListIcon, SearchIcon } from "@viola/ui";
import { usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import { TrackArt } from "../../../../mobile/src/components/TrackArt";
import { foldText as fold, keyOf } from "../../../../mobile/src/player/remote/logic";
import { ensurePeerLibrary, useRemote } from "../../../../mobile/src/player/remote/store";
import { PhoneTracks } from "../components/PhoneTracks";
import { TrackTable } from "../components/TrackTable";

export function DesktopSearch({ focusNonce }: { focusNonce: number }) {
  const navigate = useNavigate();
  const { library, playlists, playList } = usePlayer();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusNonce]);

  const index = useMemo(
    () => library.map((t) => ({ t, key: fold(`${t.title} ${t.artist} ${t.album ?? ""}`) })),
    [library],
  );
  const words = useMemo(() => fold(query).split(/\s+/).filter(Boolean), [query]);

  const songs = useMemo(
    () =>
      words.length === 0
        ? []
        : index
            .filter(({ key }) => words.every((w) => key.includes(w)))
            .map(({ t }) => t)
            .slice(0, 120),
    [index, words],
  );

  // Telefon bağlıyken onun kütüphanesinde de aranır; liste bir kez alınır, sonra yalnız değişti mi diye sorulur.
  const { online, library: phone } = useRemote();
  useEffect(() => {
    if (online) void ensurePeerLibrary();
  }, [online, focusNonce]);
  const phoneIndex = useMemo(() => phone.tracks.map((t) => ({ t, key: fold(`${t.title} ${t.artist}`) })), [phone.tracks]);
  const phoneSongs = useMemo(
    () =>
      !online || words.length === 0
        ? []
        : phoneIndex
            .filter(({ key }) => words.every((w) => key.includes(w)))
            .map(({ t }) => t)
            .slice(0, 60),
    [online, phoneIndex, words],
  );
  const localArt = useMemo(() => new Map(library.map((t) => [keyOf(t), t.uri])), [library]);
  const phoneNote =
    phone.status === "loading" ? "Telefonun şarkı listesi alınıyor…" : phone.status === "outdated" ? "Karşı cihaz güncel değil: telefondaki Viola'yı güncelle" : "";

  const lists = useMemo(
    () =>
      words.length === 0
        ? []
        : playlists.filter((p) => words.every((w) => fold(p.name).includes(w))),
    [playlists, words],
  );

  return (
    <div className="viola-page mx-auto flex w-full max-w-[1440px] flex-col gap-7 px-6 pb-12 pt-7 lg:px-9">
      <header className="flex flex-col gap-4">
        <h1 className="font-display text-[26px] font-bold tracking-[-0.025em] text-viola-text">
          Ara
        </h1>

        <div className="relative max-w-[600px]">
          <SearchIcon
            width={17}
            height={17}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7e7d87]"
          />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Şarkı, sanatçı veya liste"
            spellCheck={false}
            autoComplete="off"
            className="h-11 w-full rounded-xl border border-white/[0.09] bg-[#16161a] pl-10 pr-10 text-[14.5px] text-viola-text placeholder:text-[#72717b] transition-colors focus:border-viola-primary focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Aramayı temizle"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="viola-press absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[#8c8a96] hover:bg-white/[0.06] hover:text-white"
            >
              <CloseIcon width={15} height={15} />
            </button>
          )}
        </div>
      </header>

      {words.length === 0 ? (
        playlists.length > 0 && (
          <section>
            <h2 className="mb-3 font-display text-[15px] font-semibold text-[#96949f]">Listeler</h2>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {playlists.slice(0, 5).map((pl) => (
                <button
                  key={pl.name}
                  type="button"
                  onClick={() => navigate(`/playlist/${encodeURIComponent(pl.name)}`)}
                  className="viola-press flex items-center gap-3 rounded-lg bg-[#151519] p-2.5 text-left transition-colors hover:bg-[#1a1a20]"
                >
                  {pl.tracks[0] ? (
                    <TrackArt uri={pl.tracks[0].uri} className="h-9 w-9 rounded-md" />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-white/[0.05]">
                      <ListIcon width={16} height={16} className="text-[#7e7d87]" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-viola-text">{pl.name}</p>
                    <p className="viola-tabular text-[11.5px] text-[#7e7d87]">{pl.tracks.length} şarkı</p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )
      ) : songs.length === 0 && lists.length === 0 && phoneSongs.length === 0 && !(online && phoneNote) ? (
        <p className="py-12 text-center text-[14px] text-[#7e7d87]">Sonuç bulunamadı</p>
      ) : (
        <div className="flex flex-col gap-8">
          {lists.length > 0 && (
            <section>
              <h2 className="mb-3 font-display text-[16px] font-semibold text-viola-text">
                Listeler
              </h2>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {lists.map((pl) => (
                  <button
                    key={pl.name}
                    type="button"
                    onClick={() => navigate(`/playlist/${encodeURIComponent(pl.name)}`)}
                    className="viola-press flex items-center gap-3 rounded-lg bg-[#151519] p-2.5 text-left transition-colors hover:bg-[#1a1a20]"
                  >
                    {pl.tracks[0] ? (
                      <TrackArt uri={pl.tracks[0].uri} className="h-10 w-10 rounded-md" />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-white/[0.05]">
                        <ListIcon width={16} height={16} className="text-[#7e7d87]" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-viola-text">{pl.name}</p>
                      <p className="viola-tabular text-[11.5px] text-[#7e7d87]">{pl.tracks.length} şarkı</p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {songs.length > 0 && (
            <section>
              <h2 className="mb-3 font-display text-[16px] font-semibold text-viola-text">
                Şarkılar
              </h2>
              <TrackTable tracks={songs} onPlay={(i) => playList(songs, i)} />
            </section>
          )}

          {online && (phoneSongs.length > 0 || phoneNote) && (
            <section>
              <h2 className="mb-3 font-display text-[16px] font-semibold text-viola-text">Telefondaki şarkılar</h2>
              {phoneNote && phoneSongs.length === 0 ? (
                <p className="text-[13px] text-[#7e7d87]">{phoneNote}</p>
              ) : (
                <PhoneTracks tracks={phoneSongs} artOf={(key) => localArt.get(key)} />
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
