import { useMemo, useRef } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { HeartIcon, ListIcon, PlayIcon, ShuffleIcon, TrashIcon } from "@viola/ui";
import { usePlayer } from "../../../../mobile/src/player/PlayerProvider";
import { coverSrc, forgetList, loadCovers, safeName } from "../../../../mobile/src/player/lists";
import {
  LIKED_NAME,
  deleteList,
  imageFileToCover,
  renameList,
  setListCover,
  trackKey,
  useFolderExtras,
  useUserCovers,
} from "../../../../mobile/src/player/userData";
import { useTrackMenu } from "../../../../mobile/src/components/TrackMenu";
import { TrackArt } from "../../../../mobile/src/components/TrackArt";
import { TrackTable } from "../components/TrackTable";

function shuffled<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function DesktopPlaylist({ forceLiked = false }: { forceLiked?: boolean }) {
  const navigate = useNavigate();
  const params = useParams();
  const name = forceLiked ? LIKED_NAME : (params.name ?? "");

  const { playlists, playList, deleteTracks } = usePlayer();
  const { toast } = useTrackMenu();

  const list = playlists.find((p) => (forceLiked ? p.kind === "liked" : p.name === name));
  const kind = forceLiked ? "liked" : (list?.kind ?? "folder");
  const tracks = list?.tracks ?? [];
  const extraKeys = useFolderExtras()[name] ?? [];

  const userCovers = useUserCovers();
  const folderCover = useMemo(() => coverSrc(loadCovers()[safeName(name)] ?? loadCovers()[name]), [name]);
  const cover = kind === "user" ? userCovers[name] : folderCover;
  const fileRef = useRef<HTMLInputElement>(null);

  const totalMin = useMemo(
    () => Math.round(tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0) / 60000),
    [tracks],
  );

  const pickCover = (file: File | undefined) => {
    if (!file) return;
    imageFileToCover(file)
      .then((dataUrl) => setListCover(name, dataUrl))
      .catch(() => toast("Kapak eklenemedi"));
  };

  const handleRename = () => {
    const nextName = window.prompt("Yeni liste adı", name);
    if (nextName === null) return;
    const renamed = renameList(name, nextName);
    if (renamed) {
      toast("Ad güncellendi");
      navigate(`/playlist/${encodeURIComponent(renamed)}`, { replace: true });
    } else {
      toast("Bu ad kullanılamıyor");
    }
  };

  const handleDelete = () => {
    if (kind === "user") {
      if (!window.confirm(`"${name}" listesi silinsin mi? Şarkı dosyaları silinmez.`)) return;
      deleteList(name);
      toast(`"${name}" silindi`);
      navigate("/playlists", { replace: true });
      return;
    }
    if (kind === "folder" && list) {
      const own = list.owned ?? list.tracks;
      if (
        !window.confirm(
          `"${name}" listesi ve içindeki ${own.length} dosya silinsin mi? Bu işlem geri alınamaz.`,
        )
      ) {
        return;
      }
      deleteTracks(own)
        .then((n) => {
          if (n >= own.length) forgetList(name);
          toast(`${n} şarkı silindi`);
          navigate("/playlists", { replace: true });
        })
        .catch(() => toast("Silinemedi"));
    }
  };

  return (
    <div className="viola-page mx-auto flex w-full max-w-[1440px] flex-col gap-7 px-6 pb-12 pt-7 lg:px-9">
      <header className="flex flex-col gap-6 border-b border-white/[0.06] pb-6 sm:flex-row sm:items-end">
        {kind === "user" && (
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              pickCover(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        )}

        <div
          role={kind === "user" ? "button" : undefined}
          tabIndex={kind === "user" ? 0 : undefined}
          aria-label={kind === "user" ? "Kapak fotoğrafı seç" : undefined}
          onClick={kind === "user" ? () => fileRef.current?.click() : undefined}
          onKeyDown={
            kind === "user"
              ? (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    fileRef.current?.click();
                  }
                }
              : undefined
          }
          className={`group relative flex h-40 w-40 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#18181d] lg:h-44 lg:w-44 ${
            kind === "user" ? "viola-press cursor-pointer" : ""
          }`}
        >
          {cover ? (
            <img src={cover} alt="" className="h-full w-full object-cover" />
          ) : kind === "liked" ? (
            <div className="flex h-full w-full items-center justify-center bg-[#5b0d6a]">
              <HeartIcon width={54} height={54} className="text-white/90" />
            </div>
          ) : tracks[0] ? (
            <TrackArt uri={tracks[0].uri} size={320} className="h-full w-full rounded-none" />
          ) : (
            <ListIcon width={44} height={44} className="text-[#5c5a66]" />
          )}

          {kind === "user" && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-[12.5px] font-medium text-white opacity-0 transition-opacity group-hover:opacity-100">
              {cover ? "Kapağı değiştir" : "Kapak ekle"}
            </span>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div>
            <h1 className="truncate font-display text-[28px] font-bold tracking-[-0.03em] text-viola-text lg:text-[34px]">
              {name}
            </h1>
            <p className="viola-tabular mt-1 text-[13px] text-[#8c8a96]">
              {tracks.length > 0 ? `${tracks.length} şarkı · ${totalMin} dk` : "0 şarkı"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {tracks.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => playList(tracks, 0)}
                  className="viola-press-soft flex h-9 items-center gap-2 rounded-lg bg-viola-primary px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#b10ec7]"
                >
                  <PlayIcon width={14} height={14} />
                  <span>Oynat</span>
                </button>
                <button
                  type="button"
                  onClick={() => playList(shuffled(tracks), 0)}
                  className="viola-press flex h-9 items-center gap-2 rounded-lg border border-white/[0.09] bg-white/[0.04] px-3.5 text-[13px] font-medium text-viola-text transition-colors hover:bg-white/[0.08]"
                >
                  <ShuffleIcon width={14} height={14} />
                  <span>Karışık</span>
                </button>
              </>
            )}

            {kind === "user" && (
              <>
                <button
                  type="button"
                  onClick={handleRename}
                  className="viola-press h-9 rounded-lg border border-white/[0.09] px-3.5 text-[13px] font-medium text-[#c5c3ce] transition-colors hover:border-white/[0.16] hover:text-white"
                >
                  Adı değiştir
                </button>
                {cover && (
                  <button
                    type="button"
                    onClick={() => setListCover(name, null)}
                    className="viola-press h-9 rounded-lg border border-white/[0.09] px-3.5 text-[13px] font-medium text-[#c5c3ce] transition-colors hover:border-white/[0.16] hover:text-white"
                  >
                    Kapağı kaldır
                  </button>
                )}
              </>
            )}

            {kind !== "liked" && list && (
              <button
                type="button"
                aria-label="Listeyi sil"
                title="Listeyi sil"
                onClick={handleDelete}
                className="viola-press flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.09] text-[#8c8a96] transition-colors hover:border-red-400/40 hover:bg-red-500/10 hover:text-red-300"
              >
                <TrashIcon width={16} height={16} />
              </button>
            )}
          </div>
        </div>
      </header>

      {tracks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3.5 py-16 text-center">
          <p className="text-[14px] text-[#8c8a96]">
            {kind === "liked" ? "Beğenilen şarkı yok" : "Liste boş"}
          </p>
          <button
            type="button"
            onClick={() => navigate("/local")}
            className="viola-press h-9 rounded-lg border border-white/[0.09] bg-white/[0.04] px-4 text-[13px] font-medium text-viola-text hover:bg-white/[0.08]"
          >
            Yerel kütüphane
          </button>
        </div>
      ) : (
        <TrackTable
          tracks={tracks}
          onPlay={(i) => playList(tracks, i)}
          fromList={(t) =>
            kind === "user" || (kind === "folder" && extraKeys.includes(trackKey(t)))
              ? name
              : undefined
          }
        />
      )}
    </div>
  );
}
