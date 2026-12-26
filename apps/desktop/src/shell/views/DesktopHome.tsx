import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { DotsVerticalIcon, HeartIcon, ListIcon, PlayIcon, ShuffleIcon } from "@viola/ui";
import { formatTime, usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import { useHomeData } from "../../../../mobile/src/player/stats";
import { coverSrc, loadCovers, repairCovers } from "../../../../mobile/src/player/lists";
import { LIKED_NAME, useUserCovers } from "../../../../mobile/src/player/userData";
import { StreamBadge } from "../../../../mobile/src/components/StreamBadge";
import { usePeerHas } from "../../../../mobile/src/player/remote/store";
import { TrackArt } from "../../../../mobile/src/components/TrackArt";
import { useTrackMenu } from "../../../../mobile/src/components/TrackMenu";
import { EqBars } from "../components/EqBars";
import { ViolaMark } from "../icons";

function shuffled<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function DesktopHome() {
  const navigate = useNavigate();
  const { library, playlists, current, playing, playList, playTrack, toggle } = usePlayer();
  const menu = useTrackMenu();
  const peerHas = usePeerHas();
  const data = useHomeData();
  const [covers, setCovers] = useState(loadCovers);
  const userCovers = useUserCovers();

  useEffect(() => repairCovers(() => setCovers(loadCovers())), []);

  const resume = data.resume && current?.id !== data.resume.track.id ? data.resume : null;
  const playableRecent = useMemo(
    () => data.recent.filter((item) => Boolean(item.track)),
    [data.recent],
  );
  const mixes = useMemo(() => data.mixes.filter((m) => m.tracks.length > 0), [data.mixes]);
  const libraryPreview = useMemo(() => library.slice(0, 8), [library]);

  const handleResume = () => {
    if (!resume) return;
    const idx = library.findIndex((t) => t.id === resume.track.id);
    if (idx >= 0) playTrack(idx);
    else playList([resume.track], 0);
  };

  return (
    <div className="viola-page mx-auto flex w-full max-w-[1440px] flex-col gap-9 px-6 pb-12 pt-7 lg:px-9">
      <header className="flex items-center justify-between gap-4">
        <h1 className="font-display text-[26px] font-bold tracking-[-0.025em] text-viola-text">
          Ana Sayfa
        </h1>

        {library.length > 1 && (
          <button
            type="button"
            onClick={() => playList(shuffled(library), 0)}
            className="viola-press flex h-9 items-center gap-2 rounded-lg border border-white/[0.09] bg-white/[0.04] px-3.5 text-[13px] font-medium text-viola-text transition-colors hover:bg-white/[0.08]"
          >
            <ShuffleIcon width={15} height={15} />
            <span>Karıştır</span>
          </button>
        )}
      </header>

      {/* Kaldığın yerden devam et */}
      {resume && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.07] bg-[#151519] px-4 py-3">
          <div className="flex min-w-0 items-center gap-3.5">
            <TrackArt uri={resume.track.uri} size={120} className="h-12 w-12 shrink-0 rounded-lg" />
            <div className="min-w-0">
              <p className="truncate text-[14px] font-semibold text-viola-text">{resume.track.title}</p>
              <p className="viola-tabular truncate text-[12.5px] text-[#8c8a96]">
                {resume.track.artist} · {formatTime(resume.positionMs)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleResume}
            className="viola-press-soft flex h-9 shrink-0 items-center gap-2 rounded-lg bg-viola-primary px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#b10ec7]"
          >
            <PlayIcon width={14} height={14} />
            <span>Devam et</span>
          </button>
        </div>
      )}

      {/* Son çalınanlar */}
      {playableRecent.length > 0 && (
        <section>
          <h2 className="mb-3.5 font-display text-[17px] font-semibold tracking-[-0.015em] text-viola-text">
            Son çalınanlar
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {playableRecent.slice(0, 6).map((item, idx) => {
              const track = item.track!;
              const active = current?.id === track.id;
              const allTracks = playableRecent.map((r) => r.track!);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => (active ? toggle() : playList(allTracks, idx))}
                  className="viola-press group flex flex-col rounded-xl p-2 text-left transition-colors hover:bg-white/[0.04]"
                >
                  <div className="relative mb-2.5 aspect-square w-full overflow-hidden rounded-lg bg-[#18181d]">
                    <TrackArt uri={track.uri} size={240} className="h-full w-full rounded-none" />
                    <span className="absolute bottom-2 right-2 flex h-9 w-9 translate-y-1 items-center justify-center rounded-full bg-viola-primary text-white opacity-0 shadow-md shadow-black/50 transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100">
                      <PlayIcon width={15} height={15} />
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {active && <EqBars playing={playing} className="shrink-0" />}
                    <p
                      className={`truncate text-[13.5px] font-medium ${
                        active ? "text-[#e082f0]" : "text-viola-text"
                      }`}
                    >
                      {track.title}
                    </p>
                  </div>
                  <p className="mt-0.5 truncate text-[12px] text-[#8c8a96]">{track.artist}</p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Listeler */}
      <section>
        <div className="mb-3.5 flex items-center justify-between">
          <h2 className="font-display text-[17px] font-semibold tracking-[-0.015em] text-viola-text">
            Listeler
          </h2>
          <button
            type="button"
            onClick={() => navigate("/playlists")}
            className="viola-press text-[12.5px] font-medium text-[#8c8a96] transition-colors hover:text-viola-text"
          >
            Tümü
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          <button
            type="button"
            onClick={() => navigate("/liked")}
            className="viola-press group flex flex-col rounded-xl p-2 text-left transition-colors hover:bg-white/[0.04]"
          >
            <div className="mb-2.5 flex aspect-square w-full items-center justify-center rounded-lg bg-[#5b0d6a]">
              <HeartIcon width={38} height={38} className="text-white/90" />
            </div>
            <p className="truncate text-[13.5px] font-medium text-viola-text">{LIKED_NAME}</p>
            <p className="viola-tabular mt-0.5 text-[12px] text-[#8c8a96]">{data.counts.liked} şarkı</p>
          </button>

          {playlists
            .filter((p) => p.kind !== "liked")
            .slice(0, 5)
            .map((pl) => {
              const plCover = pl.kind === "user" ? userCovers[pl.name] : coverSrc(covers[pl.name]);
              return (
                <button
                  key={pl.name}
                  type="button"
                  onClick={() => navigate(`/playlist/${encodeURIComponent(pl.name)}`)}
                  className="viola-press group flex flex-col rounded-xl p-2 text-left transition-colors hover:bg-white/[0.04]"
                >
                  <div className="relative mb-2.5 flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-[#18181d]">
                    {plCover ? (
                      <img src={plCover} alt="" loading="lazy" className="h-full w-full object-cover" />
                    ) : pl.tracks[0] ? (
                      <TrackArt uri={pl.tracks[0].uri} size={240} className="h-full w-full rounded-none" />
                    ) : (
                      <ListIcon width={32} height={32} className="text-[#5c5a66]" />
                    )}
                    {pl.tracks.length > 0 && (
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          playList(pl.tracks, 0);
                        }}
                        className="absolute bottom-2 right-2 flex h-9 w-9 translate-y-1 items-center justify-center rounded-full bg-viola-primary text-white opacity-0 shadow-md shadow-black/50 transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100"
                      >
                        <PlayIcon width={15} height={15} />
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[13.5px] font-medium text-viola-text">{pl.name}</p>
                  <p className="viola-tabular mt-0.5 text-[12px] text-[#8c8a96]">
                    {pl.tracks.length} şarkı
                  </p>
                </button>
              );
            })}
        </div>
      </section>

      {/* Karışımlar */}
      {mixes.length > 0 && (
        <section>
          <h2 className="mb-3.5 font-display text-[17px] font-semibold tracking-[-0.015em] text-viola-text">
            Karışımlar
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {mixes.map((mix) => (
              <button
                key={mix.id}
                type="button"
                onClick={() => playList(mix.tracks, 0)}
                className="viola-press group flex items-center gap-3 rounded-xl bg-[#151519] p-2.5 text-left transition-colors hover:bg-[#1a1a20]"
              >
                <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-[#1d1d23]">
                  {mix.tracks[0] ? (
                    <TrackArt uri={mix.tracks[0].uri} size={160} className="h-full w-full rounded-none" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <ViolaMark className="h-6 w-6" />
                    </div>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
                    <PlayIcon width={18} height={18} className="text-white" />
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium text-viola-text">{mix.title}</p>
                  <p className="mt-0.5 truncate text-[12px] text-[#8c8a96]">{mix.subtitle}</p>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Kütüphanenden */}
      {libraryPreview.length > 0 ? (
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-[17px] font-semibold tracking-[-0.015em] text-viola-text">
              Kütüphane
            </h2>
            {library.length > libraryPreview.length && (
              <button
                type="button"
                onClick={() => navigate("/local")}
                className="viola-press text-[12.5px] font-medium text-[#8c8a96] transition-colors hover:text-viola-text"
              >
                Tümü ({library.length})
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-1 md:grid-cols-2">
            {libraryPreview.map((track, idx) => {
              const active = current?.id === track.id;
              const streamed = peerHas !== null && !peerHas(track);
              return (
                <div
                  key={track.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    menu.open(track);
                  }}
                  className={`group flex items-center gap-1 rounded-lg px-2.5 py-2 transition-colors ${
                    active ? "bg-white/[0.06]" : "hover:bg-white/[0.04]"
                  }`}
                >
                <button
                  type="button"
                  onClick={() => (active ? toggle() : playTrack(idx))}
                  className="viola-press flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <TrackArt uri={track.uri} className="h-10 w-10 rounded-md" />
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-[13.5px] font-medium ${
                        active ? "text-[#e082f0]" : "text-viola-text"
                      }`}
                    >
                      {track.title}
                    </p>
                    <p className="flex min-w-0 items-center gap-1.5 text-[12px] text-[#8c8a96]">
                      <span className="truncate">{track.artist}</span>
                      {streamed && <StreamBadge />}
                    </p>
                  </div>
                  <span className="viola-tabular text-[12px] text-[#72717b]">
                    {formatTime(track.durationMs)}
                  </span>
                  {active && <EqBars playing={playing} className="shrink-0" />}
                </button>
                  <button
                    type="button"
                    aria-label={`${track.title} için menü`}
                    onClick={() => menu.open(track)}
                    className="viola-press flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8c8a96] opacity-0 transition-opacity hover:bg-white/[0.07] hover:text-white focus:opacity-100 group-hover:opacity-100"
                  >
                    <DotsVerticalIcon width={15} height={15} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="flex flex-col items-start gap-3 py-6">
          <p className="text-[14px] text-[#8c8a96]">Kütüphane boş</p>
          <button
            type="button"
            onClick={() => navigate("/local")}
            className="viola-press h-9 rounded-lg border border-white/[0.1] bg-white/[0.04] px-4 text-[13px] font-medium text-viola-text hover:bg-white/[0.08]"
          >
            Yerel kütüphane
          </button>
        </div>
      )}
    </div>
  );
}
