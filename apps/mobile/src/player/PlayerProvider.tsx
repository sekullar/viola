import { coverColor } from "./coverColor";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { NowPlaying } from "@viola/ui";
import { ViolaPlayer, type LocalTrack, type PlayerState, type RepeatMode } from "./native";
import { ViolaDownloader } from "./downloader";
import { LIKED_NAME, publishFolderKeys, toggleLike, trackKey, useFolderExtras, useLikedKeys, useUserLists } from "./userData";
import { ephemeralTrack, persistentIds, rememberEphemeral } from "./ephemeral";
import { getRemote, remoteAsTrack } from "./remoteNow";
import { flushHistory, recordListen } from "./history";
import { buildPeerQueue, keyOf, peerErrorText, peerPosition, type OutputId } from "./remote/logic";
import {
  addToPeerQueue,
  ensurePeerLibrary,
  getRemoteState,
  holdOutput,
  notice,
  onLocalQueueChanged,
  patchPeer,
  peerNext,
  peerPlayable,
  peerPrevious,
  peerRequest,
  peerSeek,
  peerSkipTo,
  peerToggle,
  peerTrackRequest,
  selectOutput,
  setLocalPlaying,
  setTransferring,
  settleOutput,
} from "./remote/store";
import { peerAsTrack, usePeerPlayback } from "./remote/usePeerPlayback";

/** Playlist türü: indirilen klasör, kullanıcının kendi listesi ya da Beğenilenler. */
export type PlaylistKind = "folder" | "user" | "liked";

/** Bir playlist/albüm. Klasör türü: Müzik/Viola/İndirilenler/<ad>/ klasöründeki şarkılar. */
export type DlPlaylist = {
  name: string;
  tracks: LocalTrack[];
  kind: PlaylistKind;
  /** Klasör playlist'inde yalnız o klasörün kendi dosyaları (sonradan eklenenler hariç); silme ve eksik sayımı bunu kullanır. */
  owned?: LocalTrack[];
};

export type LibraryStatus = "loading" | "ready" | "denied" | "unavailable";

/** Çalan şarkı bilgisi; ilerleme (saniyede iki kez değişir) ayrı tutulur: usePlayerProgress. */
export type NowInfo = Omit<NowPlaying, "progress">;

type PlayerContextValue = {
  library: LocalTrack[];
  status: LibraryStatus;
  rescan: () => void;
  /** Şu an çalan şarkı (yoksa null). */
  current: LocalTrack | null;
  /** Oynatıcıdaki aktif öğenin kimliği (yerel şarkı ya da akışta SearchResult.id; yoksa ""). */
  mediaId: string;
  /** Oynatıcı şu an çalıyor mu? */
  playing: boolean;
  now: NowInfo | null;
  /** Çalan şarkının kapağı (data URL) ve kapaktan çıkarılan ton. */
  cover: string | null;
  tint: string | null;
  duration: string;
  durationMs: number;
  seek: (fraction: number) => void;
  boosterOn: boolean;
  setBooster: (on: boolean) => void;
  shuffle: boolean;
  toggleShuffle: () => void;
  repeat: RepeatMode;
  cycleRepeat: () => void;
  speed: number;
  setSpeed: (speed: number) => void;
  /** Uyku zamanlayıcısı bitişi (epoch ms); 0 = kapalı. */
  sleepAt: number;
  setSleep: (minutes: number) => void;
  playTrack: (index: number) => void;
  /** Verilen listeyi kuyruk yapıp `index`'ten çalar (playlist sayfası için). */
  playList: (tracks: LocalTrack[], index: number) => void;
  playlists: DlPlaylist[];
  toggle: () => void;
  next: () => void;
  previous: () => void;
  /** Kuyruk işlemleri. */
  getQueue: () => Promise<{ tracks: LocalTrack[]; index: number }>;
  skipTo: (index: number) => void;
  moveInQueue: (from: number, to: number) => Promise<void>;
  removeFromQueue: (index: number) => Promise<void>;
  addToQueue: (track: LocalTrack, next: boolean) => Promise<void>;
  /** Şarkı dosyalarını cihazdan siler; silinen sayıyı döndürür. */
  deleteTracks: (tracks: LocalTrack[]) => Promise<number>;
  isLiked: (track: { title: string; artist: string }) => boolean;
  toggleLike: (track: { title: string; artist: string }) => void;
  /**
   * Etkin çıkış karşı cihaz: çalan şarkı, konum, kumanda ve kuyruk oraya aittir. Karıştırma, tekrar, hız, uyku ve kuyruk
   * düzenleme yalnız bu cihazda çalışır.
   */
  onPeer: boolean;
  /** Çalmayı öbür cihaza devreder ("local": buraya al, "peer": oraya aktar). */
  transfer: (to: OutputId) => Promise<void>;
  /** Çıkıştan bağımsız olarak karşı cihazda çalar ve çıkışı oraya alır. */
  playOnPeer: (tracks: { title: string; artist: string }[], index: number) => Promise<void>;
};

const PlayerContext = createContext<PlayerContextValue | null>(null);
const ProgressContext = createContext<number>(0);

/** Şarkı sonu yumuşak geçiş süresi (sn); 0 = kapalı. */
export function loadFade(): number {
  try {
    return Math.max(0, Number(localStorage.getItem("viola.fade")) || 0);
  } catch {
    return 0;
  }
}

export function loadNormalize(): boolean {
  try {
    return localStorage.getItem("viola.normalize") !== "0";
  } catch {
    return true;
  }
}

export function saveNormalize(on: boolean) {
  try {
    localStorage.setItem("viola.normalize", on ? "1" : "0");
  } catch {
    /* yoksay */
  }
  void ViolaPlayer.setNormalize({ enabled: on }).catch(() => {});
}

export function saveFade(sec: number) {
  try {
    localStorage.setItem("viola.fade", String(sec));
  } catch {
    /* yoksay */
  }
  void ViolaPlayer.setFade({ seconds: sec }).catch(() => {});
}

export function formatTime(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const SESSION_KEY = "viola.session";
type Session = { ids: string[]; currentId: string; positionMs: number; shuffle: boolean; repeat: RepeatMode; speed: number };

const LIB_KEY = "viola.library.v1";
let libraryCacheHit = false;
function loadLibraryCache(): LocalTrack[] {
  try {
    const v = JSON.parse(localStorage.getItem(LIB_KEY) ?? "null") as LocalTrack[] | null;
    if (Array.isArray(v) && v.length > 0) {
      libraryCacheHit = true;
      return v;
    }
  } catch {
    /* önbellek yok sayılır */
  }
  return [];
}
function sameLibrary(a: LocalTrack[], b: LocalTrack[]) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].id !== b[i].id || a[i].title !== b[i].title || a[i].artist !== b[i].artist) return false;
  return true;
}
function saveLibraryCache(tracks: LocalTrack[]) {
  const run = () => {
    try {
      localStorage.setItem(LIB_KEY, JSON.stringify(tracks));
    } catch {
      /* dolu: yok say */
    }
  };
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
  if (ric) ric(run);
  else setTimeout(run, 500);
}

function loadSession(): Session | null {
  try {
    const v = localStorage.getItem(SESSION_KEY);
    return v ? (JSON.parse(v) as Session) : null;
  } catch {
    return null;
  }
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  // Son tarama sonucu önbellekten gelir: ekranlar ilk karede dolu açılır, gerçek tarama arkada sessizce yeniler.
  const [library, setLibrary] = useState<LocalTrack[]>(() => loadLibraryCache());
  const [status, setStatus] = useState<LibraryStatus>(() => (libraryCacheHit ? "ready" : "loading"));
  const [state, setState] = useState<PlayerState | null>(null);
  const [stateLoaded, setStateLoaded] = useState(false);
  // Kuyruk kimlikleri (sırayla); uygulama kapanınca oturumu geri yüklemek için saklanır.
  const queueIds = useRef<string[]>([]);
  const stateRef = useRef<PlayerState | null>(null);
  stateRef.current = state;
  const libraryRef = useRef<LocalTrack[]>([]);
  libraryRef.current = library;
  const likedKeys = useLikedKeys();
  const userLists = useUserLists();
  const folderExtras = useFolderExtras();
  const [boosterOn, setBoosterOn] = useState(() => {
    try {
      return localStorage.getItem("viola.booster") === "1";
    } catch {
      return false;
    }
  });

  // Üst üste gelen taramalarda yalnızca en sonuncusunun sonucu yazılır (eski tarama geç biterse listeyi ezmesin).
  const scanSeq = useRef(0);
  const rescan = useCallback(() => {
    const seq = ++scanSeq.current;
    // Liste zaten yüklüyse yeniden tarama sessiz olur; ekranlar "taranıyor"a dönüp boşalmaz.
    setStatus((s) => (s === "ready" ? s : "loading"));
    ViolaPlayer.scanLocal()
      .then((r) => {
        if (seq !== scanSeq.current) return;
        setLibrary((old) => (sameLibrary(old, r.tracks) ? old : r.tracks));
        setStatus("ready");
        saveLibraryCache(r.tracks);
      })
      .catch((e: { code?: string }) => {
        if (seq !== scanSeq.current) return;
        setStatus(e?.code === "PERMISSION_DENIED" ? "denied" : "unavailable");
      });
  }, []);

  useEffect(() => {
    rescan();
    // Kayıtlı sound booster tercihini servise bildir (servis yeniden başlamış olabilir).
    ViolaPlayer.setBooster({ enabled: boosterOn }).catch(() => {});
    ViolaPlayer.setFade({ seconds: loadFade() }).catch(() => {});
    ViolaPlayer.setNormalize({ enabled: loadNormalize() }).catch(() => {});
    // Kayıt sözü bitmeden temizlik gelirse (StrictMode) dinleyici yine de kaldırılsın diye sözün kendisi tutulur.
    const accept = (s: PlayerState) => {
      if (s.pc) rememberEphemeral([s.pc]);
      setState(s);
    };
    const sub = ViolaPlayer.addListener("state", accept);
    // Servis arka planda çalıyorsa (uygulama yeniden açıldı) durumu geri al.
    ViolaPlayer.getState()
      .then(accept)
      .catch(() => {})
      .finally(() => setStateLoaded(true));
    return () => {
      sub.then((h) => h.remove()).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rescan]);

  // Yeni inen şarkılar kütüphaneye girsin; hangi sekmede olunursa olsun. Playlist inerken art arda gelen
  // "done" olayları tek taramada toplanır.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sub = ViolaDownloader.addListener("dl", (e) => {
      if (e.type !== "done" || e.exists) return;
      clearTimeout(timer);
      timer = setTimeout(rescan, 800);
    });
    return () => {
      clearTimeout(timer);
      sub.then((h) => h.remove()).catch(() => {});
    };
  }, [rescan]);

  // Uygulama öne gelince (en çok dakikada bir) kütüphane yenilenir: bilgisayara Phoneix ile gelen şarkılar kendiliğinden görünür.
  useEffect(() => {
    let last = Date.now();
    const onFront = () => {
      if (document.hidden || Date.now() - last < 60_000) return;
      last = Date.now();
      rescan();
    };
    window.addEventListener("focus", onFront);
    document.addEventListener("visibilitychange", onFront);
    return () => {
      window.removeEventListener("focus", onFront);
      document.removeEventListener("visibilitychange", onFront);
    };
  }, [rescan]);

  const byId = useMemo(() => new Map(library.map((t) => [t.id, t])), [library]);
  // Anahtar (sanatçı+başlık) → şarkı; aynı şarkı birden çok kopyaysa ilki.
  const byKey = useMemo(() => {
    const m = new Map<string, LocalTrack>();
    for (const t of library) if (!m.has(trackKey(t))) m.set(trackKey(t), t);
    return m;
  }, [library]);

  // Oturumu geri yükle: uygulama sıfırdan açıldı ve servis boşsa son kuyruk, şarkı ve konum çalmadan hazırlanır.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current || !stateLoaded || status !== "ready") return;
    restored.current = true;
    if (stateRef.current?.hasQueue) {
      // Servis çalışıyor: kuyruk kimliklerini ondan al.
      ViolaPlayer.getQueue()
        .then((q) => (queueIds.current = q.ids))
        .catch(() => {});
      return;
    }
    const saved = loadSession();
    if (!saved) return;
    const tracks = saved.ids.map((id) => byId.get(id)).filter((t): t is LocalTrack => !!t);
    if (tracks.length === 0) return;
    const at = tracks.findIndex((t) => t.id === saved.currentId);
    const index = Math.max(0, at);
    queueIds.current = tracks.map((t) => t.id);
    ViolaPlayer.setQueue({ tracks, index, play: false, positionMs: at >= 0 ? saved.positionMs : 0 })
      .then(() => Promise.all([
        ViolaPlayer.setShuffle({ enabled: saved.shuffle }),
        ViolaPlayer.setRepeat({ mode: saved.repeat }),
        ViolaPlayer.setSpeed({ speed: saved.speed }),
      ]))
      .catch(() => {});
  }, [stateLoaded, status, byId]);

  // Oturumu kaydet: şarkı değişince, duraklayınca ve çalarken 5 sn'de bir.
  const mediaId = state?.mediaId ?? "";
  const playing = state?.playing ?? false;
  const hasQueue = state?.hasQueue ?? false;
  const shuffle = state?.shuffle ?? false;
  const repeat = state?.repeat ?? 0;
  const speed = state?.speed ?? 1;
  const sleepAt = state?.sleepAt ?? 0;
  const saveSession = useCallback(() => {
    const st = stateRef.current;
    const ids = persistentIds(queueIds.current); // bilgisayardan akan şarkılar oturuma yazılmaz
    if (!st || !st.hasQueue || !st.mediaId || ids.length === 0) return;
    const s: Session = {
      ids,
      currentId: st.mediaId,
      positionMs: st.positionMs,
      shuffle: st.shuffle,
      repeat: st.repeat,
      speed: st.speed,
    };
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    } catch {
      /* yok say */
    }
  }, []);
  useEffect(saveSession, [saveSession, mediaId, playing, shuffle, repeat, speed]);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(saveSession, 5000);
    return () => clearInterval(t);
  }, [playing, saveSession]);

  // Uygulama yeniden açıldığında kuyruk bilinmez; mediaId ile kütüphaneden bulunur.
  // Kütüphanede yoksa akıştan çalan bir arama sonucudur (başlık/kapak remoteNow'dan).
  const current = useMemo(
    () => (hasQueue ? byId.get(mediaId) ?? ephemeralTrack(mediaId) ?? (mediaId ? remoteAsTrack(mediaId) : null) : null),
    [hasQueue, mediaId, byId],
  );
  const currentRef = useRef<LocalTrack | null>(null);
  currentRef.current = current;

  // Dinleme geçmişi: her saniye yoklanır. Dinlenen süre = konum farkı ile duvar saati farkının küçüğü
  // (ileri sarma sayılmaz, arka planda zamanlayıcı yavaşlasa da süre kaybolmaz). Şarkı ~30 sn (ya da yarısı) çalınınca bir "çalma" sayılır.
  useEffect(() => {
    const L = {
      id: "",
      track: null as LocalTrack | null,
      cover: undefined as string | undefined,
      acc: 0,
      counted: false,
      pending: 0,
      lastPos: 0,
      lastAt: 0,
      wasPlaying: false,
    };
    const flush = (counted: boolean) => {
      if (L.track && (L.pending > 0 || counted)) recordListen({ title: L.track.title, artist: L.track.artist, cover: L.cover }, L.pending, counted);
      L.pending = 0;
    };
    const tick = () => {
      const st = stateRef.current;
      const cur = currentRef.current;
      const at = Date.now();
      const wall = L.lastAt ? at - L.lastAt : 0;
      L.lastAt = at;
      const active = !!st && st.playing && st.hasQueue && !!cur && cur.id === st.mediaId;
      if (!active) {
        flush(false);
        L.wasPlaying = false;
        return;
      }
      if (st.mediaId !== L.id) {
        flush(false);
        L.id = st.mediaId;
        L.track = cur;
        L.cover = cur.uri ? undefined : getRemote(cur.id)?.cover;
        L.acc = 0;
        L.counted = false;
        L.lastPos = st.positionMs;
        L.wasPlaying = true;
        return;
      }
      // Tek şarkı tekrarında konum başa sarar: yeni dinleme.
      if (L.lastPos > st.durationMs * 0.85 && st.positionMs < L.lastPos - 5000 && st.durationMs > 0) {
        flush(false);
        L.acc = 0;
        L.counted = false;
      }
      const dPos = st.positionMs - L.lastPos;
      L.lastPos = st.positionMs;
      const dt = L.wasPlaying && dPos > 0 ? Math.min(dPos, wall, 120000) : 0;
      L.wasPlaying = true;
      L.acc += dt;
      L.pending += dt;
      const need = Math.min(30000, (st.durationMs || 60000) / 2);
      let counted = false;
      if (!L.counted && L.acc >= need) {
        L.counted = true;
        counted = true;
      }
      if (counted || L.pending >= 15000) flush(counted);
    };
    const t = setInterval(tick, 1000);
    return () => {
      clearInterval(t);
      flush(false);
      flushHistory();
    };
  }, []);

  // Tek oynatıcı: etkin çıkış karşı cihazsa ekranda (ve kumandada) oradaki şarkı durur; yerel çalma, geçmiş ve oturum etkilenmez.
  useEffect(() => setLocalPlaying(hasQueue && playing), [hasQueue, playing]);
  const peer = usePeerPlayback(byKey);
  const onPeer = peer !== null;
  const shown = peer ? peer.track : current;
  const shownPlaying = peer ? !!peer.snapshot?.playing : playing;

  const now = useMemo<NowInfo | null>(
    () => (shown ? { title: shown.title, artist: shown.artist, playing: shownPlaying } : null),
    [shown, shownPlaying],
  );

  // Çalan şarkının kapağı: şarkı değişince bir kez çekilir; son birkaç şarkınınki önbellekte kalır
  // (600 px base64 kapaklar büyük, sınırsız biriktirilmez).
  const coverCache = useRef(new Map<string, { cover?: string; color?: string }>());
  const [art, setArt] = useState<{ cover?: string; color?: string }>({});
  // Akış şarkılarında yalnız kapak adresi vardır; renk (görselleştirme / karşıt renk için) kapaktan çıkarılır.
  const [derived, setDerived] = useState<{ cover: string; color: string } | null>(null);
  useEffect(() => {
    const cv = art.cover;
    if (!cv || art.color) return;
    let live = true;
    coverColor(cv).then((c) => {
      if (live && c) setDerived({ cover: cv, color: c });
    });
    return () => {
      live = false;
    };
  }, [art.cover, art.color]);
  useEffect(() => {
    if (!shown) {
      setArt({});
      return;
    }
    // Akış şarkısının yerel dosyası yok: kapak adresi arama sonucundan gelir.
    if (!shown.uri) {
      setArt({ cover: getRemote(shown.id)?.cover });
      return;
    }
    const hit = coverCache.current.get(shown.id);
    if (hit) {
      setArt(hit);
      return;
    }
    let live = true;
    ViolaPlayer.getCover({ uri: shown.uri })
      .then((r) => {
        const cache = coverCache.current;
        cache.set(shown.id, r);
        if (cache.size > 12) cache.delete(cache.keys().next().value!);
        if (live) setArt(r);
      })
      .catch(() => live && setArt({}));
    return () => {
      live = false;
    };
  }, [shown]);

  const playlists = useMemo<DlPlaylist[]>(() => {
    const m = new Map<string, LocalTrack[]>();
    for (const t of library) {
      const rest = (t.path ?? "").split("İndirilenler/")[1]?.replace(/\/$/, "");
      if (!rest) continue;
      m.set(rest, [...(m.get(rest) ?? []), t]);
    }
    // Klasör playlist'lerine sonradan eklenenler (klasörü olmayan ad da olabilir: yok sayılır).
    const folders = [...m.entries()]
      .map(([name, tracks]): DlPlaylist => {
        // İndirme sırası = Spotify'daki sıra (şarkılar sırayla iner); eşitlikte ada göre.
        const owned = [...tracks].sort((a, b) => (a.added ?? 0) - (b.added ?? 0) || a.title.localeCompare(b.title, "tr"));
        const have = new Set(owned.map((t) => trackKey(t)));
        const added = (folderExtras[name] ?? []).filter((k) => !have.has(k)).map((k) => byKey.get(k)).filter((t): t is LocalTrack => !!t);
        return { name, kind: "folder", tracks: [...owned, ...added], owned };
      })
      .sort((a, b) => a.name.localeCompare(b.name, "tr"));

    const resolve = (keys: string[]) => keys.map((k) => byKey.get(k)).filter((t): t is LocalTrack => !!t);

    // Öbür cihazdan gelen klasör playlist'leri (bu cihazda klasörü yok): şarkılardan en az biri burada varsa gösterilir.
    for (const [name, keys] of Object.entries(folderExtras)) {
      if (m.has(name)) continue;
      const tracks = resolve(keys);
      if (tracks.length) folders.push({ name, kind: "folder", tracks, owned: [] });
    }
    folders.sort((a, b) => a.name.localeCompare(b.name, "tr"));

    const likedTracks = resolve(likedKeys);
    const out: DlPlaylist[] = [];
    if (likedTracks.length > 0) out.push({ name: LIKED_NAME, kind: "liked", tracks: likedTracks });
    for (const [name, keys] of Object.entries(userLists)) out.push({ name, kind: "user", tracks: resolve(keys) });
    return [...out, ...folders];
  }, [library, byKey, likedKeys, userLists, folderExtras]);

  // Bu cihazdaki klasör playlist'leri eşitleme verisine yazılır (öbür cihazda playlist olarak görünsün diye).
  useEffect(() => {
    if (status !== "ready") return;
    const own: Record<string, string[]> = {};
    for (const p of playlists) if (p.kind === "folder" && p.owned?.length) own[p.name] = p.owned.map(trackKey);
    publishFolderKeys(own);
  }, [playlists, status]);

  // Kuyruk değişince kimlikleri yenile (oturum kaydı ve kuyruk ekranı için).
  const syncQueueIds = useCallback(
    () =>
      ViolaPlayer.getQueue()
        .then((q) => {
          queueIds.current = q.ids;
          saveSession();
        })
        .catch(() => {}),
    [saveSession],
  );

  // Kuyruk uygulama dışından değiştiyse (karşı cihaz komutu, dış kontrol) kimlikler yeniden okunur; yoksa oturum eski listeyle saklanır.
  useEffect(() => {
    if (hasQueue && mediaId && queueIds.current.length > 0 && !queueIds.current.includes(mediaId)) void syncQueueIds();
  }, [hasQueue, mediaId, syncQueueIds]);

  const [queueVersion, setQueueVersion] = useState(0);
  useEffect(
    () =>
      onLocalQueueChanged(() => {
        void syncQueueIds();
        setQueueVersion((v) => v + 1); // getQueue yenilenir, açık kuyruk ekranı yeniden okur
      }),
    [syncQueueIds],
  );

  const durationMs = (peer ? peer.snapshot?.durationMs : state?.durationMs) || shown?.durationMs || 0;

  const startLocal = useCallback((tracks: LocalTrack[], index: number, positionMs = 0) => {
    queueIds.current = tracks.map((t) => t.id);
    return ViolaPlayer.setQueue({ tracks, index, play: true, positionMs });
  }, []);

  /**
   * Çalmayı başlatan istek: önce burası susar, sonra istek gider; başarısızsa çıkış ve yerel çalma geri alınır.
   * Böylece iki cihaz aynı anda duyulmaz.
   */
  const startOnPeer = useCallback(async (payload: Record<string, unknown>, preview: Parameters<typeof patchPeer>[0]) => {
    const wasPlaying = !!stateRef.current?.playing;
    if (wasPlaying) await ViolaPlayer.pause().catch(() => {});
    const undoOutput = holdOutput("peer");
    const undoPreview = patchPeer(preview);
    setTransferring(true);
    const r = await peerTrackRequest(payload);
    setTransferring(false);
    if (r.ok) return settleOutput();
    undoPreview();
    undoOutput();
    if (r.error === "notfound") void ensurePeerLibrary(true);
    if (wasPlaying) await ViolaPlayer.play().catch(() => {});
  }, []);

  const playOnPeer = useCallback(
    async (tracks: { title: string; artist: string }[], index: number) => {
      const { kind } = getRemoteState();
      if (!kind || !tracks[index]) return;
      const keys = tracks.map(keyOf);
      const pick = buildPeerQueue(keys, index, peerPlayable());
      if (!pick) {
        notice(peerErrorText("notfound", kind));
        void ensurePeerLibrary(); // liste eskimiş olabilir
        return;
      }
      const track = tracks[keys.indexOf(pick.key)];
      // Tek şarkı verildiyse kuyruk yollanmaz: karşı cihaz kendi kütüphanesinden sürdürür.
      await startOnPeer(
        { type: "cmd", action: "playTrack", key: pick.key, ...(tracks.length > 1 ? { queue: pick.queue } : {}) },
        { idle: false, playing: true, title: track.title, artist: track.artist, trackKey: pick.key, positionMs: 0, durationMs: 0, queue: [] },
      );
    },
    [startOnPeer],
  );

  const transferToPeer = useCallback(async () => {
    const st = stateRef.current;
    const cur = currentRef.current;
    const { kind } = getRemoteState();
    const playable = peerPlayable();
    if (!cur || !st) return selectOutput("peer");
    const key = trackKey(cur);
    if (kind && playable && !playable(key)) {
      notice(peerErrorText("notfound", kind));
      void ensurePeerLibrary();
      return;
    }
    const q = await ViolaPlayer.getQueue().catch(() => ({ ids: [] as string[], index: 0 }));
    const keys = q.ids.map((id) => byId.get(id) ?? ephemeralTrack(id)).flatMap((t) => (t ? [trackKey(t)] : []));
    const queue = buildPeerQueue(keys, keys.indexOf(key), playable)?.queue ?? [];
    const positionMs = stateRef.current?.positionMs ?? st.positionMs;
    await startOnPeer(
      { type: "handoff", trackKey: key, positionMs, play: true, queue },
      { idle: false, playing: true, title: cur.title, artist: cur.artist, trackKey: key, positionMs, durationMs: st.durationMs || cur.durationMs, queue: [] },
    );
  }, [byId, startOnPeer]);

  const transferToLocal = useCallback(async () => {
    const { peer: p, kind } = getRemoteState();
    if (!p || p.idle || !kind) return selectOutput("local");
    const track = byKey.get(p.trackKey);
    if (!track) {
      notice(kind === "pc" ? "Bu şarkı telefonda yok" : "Bu şarkı bilgisayarda yok");
      return;
    }
    holdOutput("local");
    setTransferring(true);
    // Önce karşı cihaz susar. Yanıt gecikirse beklenmez: buradaki yeni çalma kimliği onu zaten durdurur.
    if (p.playing) {
      await Promise.race([
        peerRequest({ type: "cmd", action: "pause" }, { silent: true }),
        new Promise((done) => setTimeout(done, 1500)),
      ]);
    }
    const rest = p.queue.map((q) => byKey.get(q.key)).filter((t): t is LocalTrack => !!t);
    const lib = libraryRef.current;
    const at = lib.indexOf(track);
    // Duraklama bildirimi geldiyse kesin konum ondadır.
    const latest = getRemoteState().peer;
    const positionMs = Math.round(peerPosition(latest?.trackKey === p.trackKey ? latest : p, Date.now()));
    try {
      if (rest.length > 0) await startLocal([track, ...rest], 0, positionMs);
      else await startLocal(at >= 0 ? lib : [track], Math.max(0, at), positionMs);
    } catch {
      notice("Devam ettirilemedi");
    }
    settleOutput();
    setTransferring(false);
  }, [byKey, startLocal]);

  const transfer = useCallback((to: OutputId) => (to === "peer" ? transferToPeer() : transferToLocal()), [transferToPeer, transferToLocal]);

  const peerQueue = peer?.snapshot?.queue;
  const value = useMemo<PlayerContextValue>(
    () => ({
      playlists,
      library,
      status,
      rescan,
      current: shown,
      mediaId: onPeer ? shown?.id ?? "" : hasQueue ? mediaId : "",
      playing: onPeer ? shownPlaying : hasQueue && playing,
      onPeer,
      transfer,
      playOnPeer,
      now,
      cover: art.cover ?? null,
      tint: art.color ?? (derived && derived.cover === art.cover ? derived.color : null),
      duration: formatTime(durationMs),
      durationMs,
      seek: (fraction) => {
        if (durationMs <= 0) return;
        if (onPeer) peerSeek(fraction * durationMs);
        else void ViolaPlayer.seek({ positionMs: Math.round(fraction * durationMs) });
      },
      boosterOn,
      setBooster: (on) => {
        setBoosterOn(on);
        try {
          localStorage.setItem("viola.booster", on ? "1" : "0");
        } catch {
          /* yok say */
        }
        void ViolaPlayer.setBooster({ enabled: on });
      },
      shuffle,
      toggleShuffle: () => void ViolaPlayer.setShuffle({ enabled: !shuffle }),
      repeat,
      cycleRepeat: () => void ViolaPlayer.setRepeat({ mode: ((repeat + 1) % 3) as RepeatMode }),
      speed,
      setSpeed: (v) => void ViolaPlayer.setSpeed({ speed: v }),
      sleepAt,
      setSleep: (minutes) => void ViolaPlayer.setSleep({ minutes }),
      playList: (tracks, index) => {
        if (onPeer) void playOnPeer(tracks, index);
        else void startLocal(tracks, index);
      },
      playTrack: (index) => {
        if (onPeer) void playOnPeer(libraryRef.current, index);
        else void startLocal(libraryRef.current, index);
      },
      toggle: () => (onPeer ? peerToggle() : void (stateRef.current?.playing ? ViolaPlayer.pause() : ViolaPlayer.play())),
      next: () => (onPeer ? peerNext() : void ViolaPlayer.next()),
      previous: () => (onPeer ? peerPrevious() : void ViolaPlayer.previous()),
      getQueue: async () => {
        if (onPeer) {
          const upcoming = (peerQueue ?? []).map((q) => byKey.get(q.key) ?? peerAsTrack(q));
          return { tracks: shown ? [shown, ...upcoming] : upcoming, index: 0 };
        }
        const q = await ViolaPlayer.getQueue();
        queueIds.current = q.ids;
        if (q.pc) rememberEphemeral(q.pc);
        return { tracks: q.ids.map((id) => byId.get(id) ?? ephemeralTrack(id)).filter((t): t is LocalTrack => !!t), index: q.index };
      },
      skipTo: (index) => (onPeer ? peerSkipTo(index) : void ViolaPlayer.skipTo({ index })),
      moveInQueue: async (from, to) => {
        await ViolaPlayer.moveItem({ from, to });
        await syncQueueIds();
      },
      removeFromQueue: async (index) => {
        await ViolaPlayer.removeItem({ index });
        await syncQueueIds();
      },
      addToQueue: async (track, next) => {
        if (onPeer) {
          await addToPeerQueue(track, next);
          return;
        }
        await ViolaPlayer.addItem({ track, next });
        await syncQueueIds();
      },
      deleteTracks: async (tracks) => {
        const r = await ViolaPlayer.deleteTracks({ uris: tracks.map((t) => t.uri) });
        rescan();
        return r.deleted;
      },
      isLiked: (t) => likedKeys.includes(trackKey(t)),
      toggleLike,
    }),
    [playlists, library, status, rescan, shown, shownPlaying, onPeer, peerQueue, transfer, playOnPeer, startLocal, byKey, hasQueue, mediaId, playing, now, art, derived, durationMs, boosterOn, shuffle, repeat, speed, sleepAt, byId, likedKeys, syncQueueIds, queueVersion],
  );

  return (
    <PlayerContext.Provider value={value}>
      <ProgressContext.Provider value={peer ? peer.positionMs : state?.positionMs ?? 0}>{children}</ProgressContext.Provider>
    </PlayerContext.Provider>
  );
}

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer, PlayerProvider içinde kullanılmalı");
  return ctx;
}

/** Çalma konumu (ms). Saniyede iki kez değişir; yalnızca ilerleme gösteren küçük bileşenler kullanmalı. */
export function usePlayerPosition() {
  return useContext(ProgressContext);
}
