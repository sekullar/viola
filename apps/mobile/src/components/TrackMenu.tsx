import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDownIcon, CheckIcon, ComputerIcon, HeartIcon, HeartOutlineIcon, ListIcon, PhoneIcon, PlusSmallIcon, QueueIcon, TrashIcon } from "@viola/ui";
import type { LocalTrack } from "../player/native";
import { usePlayer } from "../player/PlayerProvider";
import { openSendToPc } from "../player/pcTransfer";
import { keyOf } from "../player/remote/logic";
import { addToPeerQueue, canStreamToPeer, ensurePeerLibrary, onRemoteNotice, useRemote } from "../player/remote/store";
import { isPeerTrack } from "../player/remote/usePeerPlayback";
import { useSyncState } from "../player/syncClient";
import { addToList, createList, removeFromList, trackKey, useUserLists } from "../player/userData";
import { StreamBadge } from "./StreamBadge";
import { TrackArt } from "./TrackArt";

type Opts = {
  /** Şarkının açıldığı kullanıcı listesi; verilirse "Listeden çıkar" seçeneği çıkar. */
  fromList?: string;
  /** "lists": menü doğrudan playlist seçimiyle açılır. */
  startView?: "main" | "lists";
};

type Ctx = {
  open: (track: LocalTrack, opts?: Opts) => void;
  toast: (message: string) => void;
};

const TrackMenuContext = createContext<Ctx | null>(null);

export function useTrackMenu() {
  const c = useContext(TrackMenuContext);
  if (!c) throw new Error("useTrackMenu, TrackMenuProvider içinde kullanılmalı");
  return c;
}

/** Şarkı menüsü (alttan açılan panel) ve kısa bildirimler (toast). Uygulamanın her yerinden useTrackMenu().open(şarkı). */
export function TrackMenuProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<{ track: LocalTrack; opts: Opts } | null>(null);
  const [view, setView] = useState<"main" | "lists">("main");
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const toast = useCallback((m: string) => {
    setMessage(m);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 2000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => onRemoteNotice(toast), [toast]);

  const open = useCallback((track: LocalTrack, opts: Opts = {}) => {
    setView(opts.startView ?? "main");
    setTarget({ track, opts });
  }, []);
  const close = () => setTarget(null);

  const value = useMemo(() => ({ open, toast }), [open, toast]);

  return (
    <TrackMenuContext.Provider value={value}>
      {children}
      {target && <Panel track={target.track} opts={target.opts} view={view} setView={setView} onClose={close} toast={toast} />}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--viola-safe-bottom)+9rem)] z-[90] flex justify-center px-6"
      >
        {message && (
          <div key={message} className="viola-fade-in rounded-full bg-viola-surface-2 px-5 py-2.5 text-sm font-medium shadow-xl shadow-black/50">
            {message}
          </div>
        )}
      </div>
    </TrackMenuContext.Provider>
  );
}

type PanelProps = {
  track: LocalTrack;
  opts: Opts;
  view: "main" | "lists";
  setView: (v: "main" | "lists") => void;
  onClose: () => void;
  toast: (m: string) => void;
};

function Panel({ track, opts, view, setView, onClose, toast }: PanelProps) {
  const { addToQueue, isLiked, toggleLike, deleteTracks, playlists, onPeer, playOnPeer } = usePlayer();
  const remote = useRemote();
  // Karşı cihaz bağlıyken orada çalma seçenekleri; orada olmayan şarkı buradan akıtılır, akıtılamıyorsa seçilemez.
  const peerName = remote.kind === "pc" ? "Bilgisayarda" : "Telefonda";
  const notThere = remote.library.status === "ready" && !remote.library.keys.has(keyOf(track));
  const streamed = notThere && canStreamToPeer(track);
  const peerMissing = notThere && !streamed;
  const peerActions = [
    { label: "çal", icon: remote.kind === "pc" ? ComputerIcon : PhoneIcon, run: () => void playOnPeer([track], 0) },
    { label: "sıradaki yap", icon: ArrowDownIcon, run: () => void addToPeerQueue(track, true) },
    { label: "sıraya ekle", icon: QueueIcon, run: () => void addToPeerQueue(track, false) },
  ];
  const onlyOnPeer = isPeerTrack(track);
  useEffect(() => void ensurePeerLibrary(), []);
  const folders = playlists.filter((pl) => pl.kind === "folder"); // indirilen (Spotify) playlist'leri
  const lists = useUserLists();
  const viaPhoneix = useSyncState().transport === "phoneix";
  const liked = isLiked(track);
  const [newName, setNewName] = useState("");

  const row = "viola-press flex w-full items-center gap-4 rounded-xl px-3 py-3.5 text-left text-[15px] font-medium";
  const icon = "h-[22px] w-[22px] text-viola-muted";

  const act = (fn: () => void | Promise<unknown>, done: string) => () => {
    Promise.resolve(fn())
      .then(() => toast(done))
      .catch(() => toast("Olmadı, tekrar dene"));
    onClose();
  };

  const remove = () => {
    if (!window.confirm(`"${track.title}" cihazdan silinsin mi? Bu geri alınamaz.`)) return;
    deleteTracks([track])
      .then((n) => toast(n > 0 ? "Şarkı silindi" : "Silinemedi (bu dosyayı Viola indirmemiş olabilir)"))
      .catch(() => toast("Silinemedi"));
    onClose();
  };

  const createAndAdd = () => {
    const n = createList(newName);
    if (!n) {
      toast("Bu ad kullanılamıyor");
      return;
    }
    addToList(n, track);
    toast(`"${n}" listesine eklendi`);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[80]">
      <button aria-label="Kapat" onClick={onClose} className="viola-fade-in absolute inset-0 cursor-default bg-black/60" />
      <div
        role="dialog"
        aria-label="Şarkı menüsü"
        className="viola-panel-in absolute inset-x-0 bottom-0 max-h-[80%] overflow-y-auto rounded-t-3xl border-t border-viola-mini-border bg-viola-surface-2 px-3 pb-[calc(var(--viola-safe-bottom)+1rem)] pt-3"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-viola-track" />
        <div className="mb-2 flex items-center gap-3 px-3 pb-3">
          <TrackArt uri={track.uri} size={160} className="h-12 w-12" />
          <div className="min-w-0">
            <p className="truncate font-semibold">{track.title}</p>
            <p className="truncate text-xs text-viola-muted">{track.artist}</p>
          </div>
        </div>

        {view === "main" ? (
          <>
            {!onPeer && !onlyOnPeer && (
              <>
                <button className={row} onClick={act(() => addToQueue(track, true), "Sıradaki olarak eklendi")}>
                  <ArrowDownIcon className={icon} /> Sıradaki olarak çal
                </button>
                <button className={row} onClick={act(() => addToQueue(track, false), "Kuyruğa eklendi")}>
                  <QueueIcon className={icon} /> Kuyruğa ekle
                </button>
              </>
            )}
            {remote.online && (
              <>
                {peerActions.map(({ label, icon: Icon, run }) => (
                  <button key={label} className={`${row} disabled:opacity-40`} disabled={peerMissing} onClick={() => { onClose(); run(); }}>
                    <Icon className={icon} />
                    <span className="min-w-0 flex-1">{peerName} {label}</span>
                    {streamed && <StreamBadge />}
                    {peerMissing && <span className="shrink-0 text-xs font-normal">{peerName} yok</span>}
                  </button>
                ))}
              </>
            )}
            <button
              className={row}
              onClick={act(() => toggleLike(track), liked ? "Beğenilerden çıkarıldı" : "Beğenilenlere eklendi")}
            >
              {liked ? <HeartIcon className="h-[22px] w-[22px] text-viola-primary" /> : <HeartOutlineIcon className={icon} />}
              {liked ? "Beğenmekten vazgeç" : "Beğen"}
            </button>
            <button className={row} onClick={() => setView("lists")}>
              <ListIcon className={icon} /> Playlist'e ekle
            </button>
            {viaPhoneix && !onlyOnPeer && (
              <button className={row} onClick={() => { onClose(); openSendToPc([track]); }}>
                <ArrowDownIcon className={`${icon} -rotate-90`} /> Bilgisayara gönder
              </button>
            )}
            {opts.fromList && (
              <button
                className={row}
                onClick={act(() => removeFromList(opts.fromList!, track), "Listeden çıkarıldı")}
              >
                <CheckIcon className={icon} /> "{opts.fromList}" listesinden çıkar
              </button>
            )}
            {!onlyOnPeer && (
              <button className={`${row} text-red-400`} onClick={remove}>
                <TrashIcon className="h-[22px] w-[22px] text-red-400" /> Cihazdan sil
              </button>
            )}
          </>
        ) : (
          <>
            <div className="mb-2 flex items-center gap-2 px-3">
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && createAndAdd()}
                placeholder="Yeni playlist adı"
                maxLength={60}
                className="min-w-0 flex-1 rounded-xl border border-viola-border bg-viola-surface px-4 py-3 text-[15px] outline-none focus:border-viola-primary"
              />
              <button
                aria-label="Oluştur ve ekle"
                onClick={createAndAdd}
                disabled={!newName.trim()}
                className="viola-press flex h-12 w-12 items-center justify-center rounded-xl bg-viola-primary disabled:opacity-40"
              >
                <PlusSmallIcon />
              </button>
            </div>
            {Object.keys(lists).length === 0 && folders.length === 0 && (
              <p className="px-3 py-4 text-sm text-viola-muted">Henüz kendi playlist'in yok. Yukarıdan bir tane oluştur.</p>
            )}
            {Object.entries(lists).map(([name, keys]) => {
              const has = keys.includes(trackKey(track));
              return (
                <button
                  key={name}
                  disabled={has}
                  className={`${row} disabled:opacity-50`}
                  onClick={act(() => addToList(name, track), `"${name}" listesine eklendi`)}
                >
                  <ListIcon className={icon} />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  {has && <CheckIcon className="h-5 w-5 text-viola-primary" />}
                </button>
              );
            })}
            {folders.length > 0 && <p className="px-3 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-viola-dim">İndirilen playlist'ler</p>}
            {folders.map((pl) => {
              const has = pl.tracks.some((x) => trackKey(x) === trackKey(track));
              return (
                <button
                  key={`f:${pl.name}`}
                  disabled={has}
                  className={`${row} disabled:opacity-50`}
                  onClick={act(() => addToList(pl.name, track), `"${pl.name}" listesine eklendi`)}
                >
                  <ListIcon className={icon} />
                  <span className="min-w-0 flex-1 truncate">{pl.name}</span>
                  {has && <CheckIcon className="h-5 w-5 text-viola-primary" />}
                </button>
              );
            })}
            <button className={`${row} text-viola-muted`} onClick={() => setView("main")}>
              Geri
            </button>
          </>
        )}
      </div>
    </div>
  );
}
