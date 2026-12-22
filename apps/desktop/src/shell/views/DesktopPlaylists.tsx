import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { HeartIcon, ListIcon, PlayIcon, PlusSmallIcon } from "@viola/ui";
import { usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import { coverSrc, loadCovers } from "../../../../mobile/src/player/lists";
import { LIKED_NAME, createList, useLikedKeys, useUserCovers } from "../../../../mobile/src/player/userData";
import { TrackArt } from "../../../../mobile/src/components/TrackArt";
import { useTrackMenu } from "../../../../mobile/src/components/TrackMenu";

export function DesktopPlaylists() {
  const navigate = useNavigate();
  const { playlists, playList } = usePlayer();
  const likedCount = useLikedKeys().length;
  const covers = useMemo(loadCovers, []);
  const userCovers = useUserCovers();
  const { toast } = useTrackMenu();

  const [newName, setNewName] = useState("");
  const otherPlaylists = playlists.filter((p) => p.kind !== "liked");
  const likedList = playlists.find((p) => p.kind === "liked");

  const handleCreate = () => {
    const created = createList(newName);
    if (!created) {
      toast(newName.trim() ? "Bu adda bir liste zaten var" : "Liste adı yaz");
      return;
    }
    setNewName("");
    toast(`"${created}" oluşturuldu`);
    navigate(`/playlist/${encodeURIComponent(created)}`);
  };

  return (
    <div className="viola-page mx-auto flex w-full max-w-[1440px] flex-col gap-7 px-6 pb-12 pt-7 lg:px-9">
      <header className="flex flex-col justify-between gap-4 border-b border-white/[0.06] pb-5 md:flex-row md:items-center">
        <h1 className="font-display text-[26px] font-bold tracking-[-0.025em] text-viola-text">
          Listeler
        </h1>

        <div className="flex w-full max-w-[320px] items-center gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreate()}
            placeholder="Yeni liste"
            maxLength={60}
            className="h-9 min-w-0 flex-1 rounded-lg border border-white/[0.09] bg-[#16161a] px-3 text-[13px] text-viola-text placeholder:text-[#72717b] focus:border-viola-primary focus:outline-none"
          />
          <button
            type="button"
            onClick={handleCreate}
            disabled={!newName.trim()}
            className="viola-press flex h-9 shrink-0 items-center gap-1 rounded-lg bg-viola-primary px-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#b10ec7] disabled:opacity-40"
          >
            <PlusSmallIcon width={15} height={15} />
            <span>Oluştur</span>
          </button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
        <button
          type="button"
          onClick={() => navigate("/liked")}
          className="viola-press group flex flex-col rounded-xl p-2 text-left transition-colors hover:bg-white/[0.04]"
        >
          <div className="relative mb-2.5 flex aspect-square w-full items-center justify-center rounded-lg bg-[#5b0d6a]">
            <HeartIcon width={42} height={42} className="text-white/90" />
            {likedList && likedList.tracks.length > 0 && (
              <span
                onClick={(e) => {
                  e.stopPropagation();
                  playList(likedList.tracks, 0);
                }}
                className="absolute bottom-2 right-2 flex h-9 w-9 translate-y-1 items-center justify-center rounded-full bg-white text-[#0a0a0c] opacity-0 shadow-md shadow-black/50 transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100"
              >
                <PlayIcon width={15} height={15} />
              </span>
            )}
          </div>
          <p className="truncate text-[13.5px] font-medium text-viola-text">{LIKED_NAME}</p>
          <p className="viola-tabular mt-0.5 text-[12px] text-[#8c8a96]">{likedCount} şarkı</p>
        </button>

        {otherPlaylists.map((pl) => {
          const cover = pl.kind === "user" ? userCovers[pl.name] : coverSrc(covers[pl.name]);
          return (
            <button
              key={pl.name}
              type="button"
              onClick={() => navigate(`/playlist/${encodeURIComponent(pl.name)}`)}
              className="viola-press group flex flex-col rounded-xl p-2 text-left transition-colors hover:bg-white/[0.04]"
            >
              <div className="relative mb-2.5 flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-[#18181d]">
                {cover ? (
                  <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" />
                ) : pl.tracks[0] ? (
                  <TrackArt uri={pl.tracks[0].uri} size={240} className="h-full w-full rounded-none" />
                ) : (
                  <ListIcon width={34} height={34} className="text-[#5c5a66]" />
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
              <p className="viola-tabular mt-0.5 text-[12px] text-[#8c8a96]">{pl.tracks.length} şarkı</p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
