import { useMemo, useRef } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronDownIcon, DownloadIcon, HeartIcon, ListIcon, PlayIcon, ShuffleIcon, TrashIcon } from "@viola/ui";
import { TrackRow } from "../components/TrackRow";
import { useTrackMenu } from "../components/TrackMenu";
import { usePlayer } from "../player/PlayerProvider";
import { coverSrc, forgetList, loadCovers, loadSources, safeName } from "../player/lists";
import { deleteList, imageFileToCover, renameList, setListCover, trackKey, useFolderExtras, useUserCovers } from "../player/userData";

function shuffled<T>(a: T[]): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
}

/** Bir playlist/albüm (indirilen klasör, kendi listen ya da Beğenilenler): kapak, başlık ve şarkılar. Dokununca liste kuyruk olarak çalar. */
export function Playlist() {
  const navigate = useNavigate();
  const { name = "" } = useParams();
  const { playlists, current, playList, deleteTracks } = usePlayer();
  const { toast } = useTrackMenu();
  const list = playlists.find((p) => p.name === name);
  const extraKeys = useFolderExtras()[name] ?? [];
  const kind = list?.kind ?? "folder";
  // Sağlayıcı yarım saniyede bir yeniden çizdiği için bir kez okunur.
  const userCovers = useUserCovers();
  const folderCover = useMemo(() => coverSrc(loadCovers()[safeName(name)] ?? loadCovers()[name]), [name]);
  const cover = kind === "user" ? userCovers[name] : folderCover;
  const fileRef = useRef<HTMLInputElement>(null);
  const pickCover = (f: File | undefined) => {
    if (!f) return;
    imageFileToCover(f)
      .then((d) => setListCover(name, d))
      .catch(() => toast("Fotoğraf eklenemedi"));
  };
  const source = useMemo(() => loadSources()[safeName(name)], [name]);
  const total = list?.tracks.reduce((s, t) => s + t.durationMs, 0) ?? 0;
  const missing = kind === "folder" && source && list ? Math.max(0, source.total - (list.owned ?? list.tracks).length) : 0;

  const rename = () => {
    const to = window.prompt("Yeni ad", name);
    if (to === null) return;
    const n = renameList(name, to);
    if (n) navigate(`/playlist/${encodeURIComponent(n)}`, { replace: true });
    else toast("Bu ad kullanılamıyor");
  };

  const remove = () => {
    if (kind === "user") {
      if (!window.confirm(`"${name}" listesi silinsin mi? Şarkı dosyaları silinmez.`)) return;
      deleteList(name);
      navigate(-1);
      return;
    }
    if (kind === "folder" && list) {
      const own = list.owned ?? list.tracks; // sonradan eklenen şarkıların dosyalarına dokunulmaz
      if (!window.confirm(`"${name}" playlist'i ve içindeki ${own.length} indirilmiş şarkı cihazdan silinsin mi? Sonradan eklediğin şarkıların dosyaları silinmez. Bu geri alınamaz.`)) return;
      deleteTracks(own)
        .then((n) => {
          if (n >= own.length) forgetList(name);
          toast(`${n} şarkı silindi`);
          navigate(-1);
        })
        .catch(() => toast("Silinemedi"));
    }
  };

  return (
    <div className="flex flex-col px-5 pb-8 pt-[calc(var(--viola-safe-top)+1rem)]">
      <header className="mb-4 flex items-center gap-2">
        <button aria-label="Geri" onClick={() => navigate(-1)} className="viola-press -ml-2 p-2 text-viola-muted">
          <ChevronDownIcon width={28} height={28} className="rotate-90" />
        </button>
        <div className="ml-auto flex items-center">
          {kind === "user" && cover && (
            <button onClick={() => setListCover(name, null)} className="viola-press px-3 py-2 text-sm font-medium text-viola-muted">
              Kapağı kaldır
            </button>
          )}
          {kind === "user" && (
            <button onClick={rename} className="viola-press px-3 py-2 text-sm font-medium text-viola-muted">
              Adı değiştir
            </button>
          )}
          {kind !== "liked" && list && (
            <button aria-label="Playlist'i sil" onClick={remove} className="viola-press p-2 text-viola-muted">
              <TrashIcon width={22} height={22} />
            </button>
          )}
        </div>
      </header>

      <div className="mb-5 flex flex-col items-center">
        {kind === "user" && (
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pickCover(e.target.files?.[0]); e.target.value = ""; }} />
        )}
        <div
          role={kind === "user" ? "button" : undefined}
          aria-label={kind === "user" ? "Kapak fotoğrafı seç" : undefined}
          onClick={kind === "user" ? () => fileRef.current?.click() : undefined}
          className={`relative mb-4 flex aspect-square w-[62%] items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-br from-viola-art-1 to-viola-art-2 shadow-2xl shadow-black/50 ${kind === "user" ? "viola-press" : ""}`}
        >
          {kind === "user" && (
            <span className="absolute bottom-2 right-2 rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white">
              {cover ? "Değiştir" : "Fotoğraf ekle"}
            </span>
          )}
          {cover ? (
            <img src={cover} alt="" decoding="async" className="h-full w-full object-cover" />
          ) : kind === "liked" ? (
            <HeartIcon width={72} height={72} className="text-white/90" />
          ) : (
            <ListIcon width={64} height={64} className="text-white/60" />
          )}
        </div>
        <h1 className="text-center font-display text-2xl font-bold tracking-tight">{name}</h1>
        <p className="mt-1 text-sm text-viola-dim">
          {list
            ? `${list.tracks.length}${missing > 0 ? `/${source!.total}` : ""} şarkı · ${Math.round(total / 60000)} dk`
            : "Bu playlist boş"}
        </p>
        {list && list.tracks.length > 0 && (
          <div className="mt-4 flex w-full gap-3">
            <button
              onClick={() => playList(list.tracks, 0)}
              className="viola-press-soft flex flex-1 items-center justify-center gap-2 rounded-full bg-viola-primary py-3 text-sm font-semibold"
            >
              <PlayIcon width={16} height={16} /> Sırayla çal
            </button>
            <button
              onClick={() => playList(shuffled(list.tracks), 0)}
              className="viola-press-soft flex flex-1 items-center justify-center gap-2 rounded-full border border-viola-primary py-3 text-sm font-semibold text-viola-primary"
            >
              <ShuffleIcon width={18} height={18} /> Karışık çal
            </button>
          </div>
        )}
        {missing > 0 && source && (
          <button
            onClick={() => navigate(`/download?url=${encodeURIComponent(source.url)}`)}
            className="viola-press mt-3 flex w-full items-center justify-center gap-2 rounded-full border border-viola-border bg-viola-surface py-3 text-sm font-semibold"
          >
            <DownloadIcon width={18} height={18} /> {missing} eksik şarkıyı indir
          </button>
        )}
      </div>

      {list && list.tracks.length === 0 && kind === "user" && (
        <p className="py-6 text-center text-sm text-viola-muted">
          Bu liste boş. Herhangi bir şarkının üç nokta menüsünden "Playlist'e ekle" ile şarkı ekleyebilirsin.
        </p>
      )}

      <ul className="flex flex-col">
        {list?.tracks.map((t, i) => (
          <TrackRow
            key={t.id}
            track={t}
            active={current?.id === t.id}
            onPlay={() => playList(list.tracks, i)}
            fromList={kind === "user" || (kind === "folder" && extraKeys.includes(trackKey(t))) ? name : undefined}
            stagger={i < 14 ? i : undefined}
          />
        ))}
      </ul>
    </div>
  );
}
