import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { DownloadIcon, HomeIcon, ListIcon, MiniPlayer, PlayerSheet, PlusIcon, TabBar, type Tab } from "@viola/ui";
import { QueueSheet } from "./components/QueueSheet";
import { GlobalPairDialog } from "./components/PairDialog";
import { PeerStrip } from "./components/PeerStrip";
import { SendToPcSheet } from "./components/SendToPcSheet";
import { BackFace } from "./components/LyricsPanel";
import { AodScreen } from "./components/AodScreen";
import { TrackMenuProvider, useTrackMenu } from "./components/TrackMenu";
import { Home } from "./screens/Home";
import { Local } from "./screens/Local";
import { Playlist } from "./screens/Playlist";
import { Playlists } from "./screens/Playlists";
import { SettingsProvider } from "./settings";
import { formatTime, PlayerProvider, usePlayer, usePlayerPosition } from "./player/PlayerProvider";
import { ViolaDiscover } from "./player/discover";

const tabs: Tab[] = [
  { path: "/home", label: "Ana Sayfa", icon: HomeIcon },
  { path: "/playlists", label: "Playlist", icon: ListIcon },
  { path: "/download", label: "İndir", icon: DownloadIcon },
  { path: "/create", label: "Oluştur", icon: PlusIcon },
];

// Ayarlar gibi üstüne açılan sayfalar sağdan girer.
const pushPages = ["/settings", "/local", "/search"];

/** Çalan şarkı + ilerleme (konum saniyede iki kez değişir; yalnızca bu küçük katmanlar yeniden çizilir, sayfalar etkilenmez). */
// Anasayfa dışındaki ağır ekranlar ayrı parçalardır; açılışta yalnızca ilk ekran çözümlenir, gerisi boşta ön yüklenir.
const loaders = {
  Create: () => import("./screens/Create").then((m) => ({ default: m.Create })),
  Download: () => import("./screens/Download").then((m) => ({ default: m.Download })),
  Settings: () => import("./screens/Settings").then((m) => ({ default: m.Settings })),
  Wrapped: () => import("./screens/Wrapped").then((m) => ({ default: m.Wrapped })),
  Search: () => import("./screens/Search").then((m) => ({ default: m.Search })),
};
const Create = lazy(loaders.Create);
const Download = lazy(loaders.Download);
const Settings = lazy(loaders.Settings);
const Wrapped = lazy(loaders.Wrapped);
const Search = lazy(loaders.Search);
function preloadScreens() {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
  const go = () => Object.values(loaders).forEach((l) => void l());
  if (ric) ric(go);
  else setTimeout(go, 1500);
}

function usePlaying() {
  const p = usePlayer();
  const position = usePlayerPosition();
  if (!p.now) return null;
  const progress = p.durationMs > 0 ? Math.min(1, position / p.durationMs) : 0;
  return { p, position, track: { ...p.now, progress } };
}

function MiniLayer({ onOpen }: { onOpen: () => void }) {
  const playing = usePlaying();
  if (!playing) return null;
  const { p, track } = playing;
  const liked = p.current ? p.isLiked(p.current) : false;
  return (
    <MiniPlayer
      track={track}
      cover={p.cover}
      liked={liked}
      onLike={() => p.current && p.toggleLike(p.current)}
      onOpen={onOpen}
      onToggle={p.toggle}
    />
  );
}

type SheetProps = { open: boolean; onClose: () => void; onQueue: () => void; onAod: () => void };

function SheetLayer({ open, onClose, onQueue, onAod }: SheetProps) {
  const playing = usePlaying();
  const menu = useTrackMenu();
  if (!playing) return null;
  const { p, position, track } = playing;
  const liked = p.current ? p.isLiked(p.current) : false;
  return (
    <PlayerSheet
      open={open}
      track={track}
      elapsed={formatTime(position)}
      duration={p.duration}
      durationMs={p.durationMs}
      onSeek={p.seek}
      cover={p.cover}
      tint={p.tint}
      boosterOn={p.boosterOn}
      onBoosterChange={p.setBooster}
      shuffle={p.shuffle}
      onShuffle={p.toggleShuffle}
      repeat={p.repeat}
      onRepeat={p.cycleRepeat}
      speed={p.speed}
      onSpeed={p.setSpeed}
      sleepAt={p.sleepAt}
      onSleep={p.setSleep}
      liked={liked}
      onLike={() => p.current && p.toggleLike(p.current)}
      onQueue={onQueue}
      onAod={onAod}
      onAddToList={() => p.current && menu.open(p.current, { startView: "lists" })}
      backFace={<BackFace tint={p.tint} title={track.title} artist={track.artist} durationMs={p.durationMs} />}
      onClose={onClose}
      onToggle={p.toggle}
      onNext={p.next}
      onPrev={p.previous}
    />
  );
}

function Shell() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { now } = usePlayer();
  useEffect(preloadScreens, []);

  // Widget / Hızlı Ayarlar kutucuğu: açılışta ve uygulama öne gelince istenen ekrana git.
  useEffect(() => {
    const go = () => {
      void ViolaDiscover.takeRoute().then(({ route }) => {
        if (route) navigate(route + (route.includes("?") ? "&" : "?") + "t=" + Date.now());
      }).catch(() => {});
    };
    go();
    window.addEventListener("violaroute", go);
    return () => window.removeEventListener("violaroute", go);
  }, [navigate]);
  const [playerOpen, setPlayerOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [aodOpen, setAodOpen] = useState(false);
  const aodRef = useRef(false); // AOD açıkken geri hareketi yalnız AOD'u kapatır, oynatıcıyı değil
  aodRef.current = aodOpen;

  // Oynatıcı açıkken şarkı kalmazsa (kuyruk boşaldı) sheet kendiliğinden kapalı sayılır.
  const sheetOpen = playerOpen && now !== null;

  // Geri tuşu / geri hareketi oynatıcıyı kapatsın (uygulamadan çıkmasın): açılırken bir geçmiş girdisi eklenir.
  useEffect(() => {
    if (!sheetOpen) return;
    window.history.pushState({ violaSheet: true }, "");
    const onPop = () => {
      if (aodRef.current || (window as unknown as { __violaFull?: boolean }).__violaFull) return;
      setQueueOpen(false);
      setPlayerOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // Arayüzden (aşağı çekme, düğme) kapandıysa eklediğimiz girdi hâlâ üstte durur; geri alınır.
      if ((window.history.state as { violaSheet?: boolean } | null)?.violaSheet) window.history.back();
    };
  }, [sheetOpen]);
  const isWrapped = pathname === "/wrapped";
  const pageClass = isWrapped
    ? "h-full"
    : pushPages.includes(pathname) || pathname.startsWith("/playlist/")
      ? "viola-page-right"
      : "viola-page";

  return (
    <div className="h-full bg-viola-bg">
      {/* Oynatıcı açılırken bu katman sheet ile aynı süre/eğriyle küçülür (yalnızca transform). */}
      <div
        className="viola-app flex h-full flex-col bg-viola-bg"
        style={{
          transform: sheetOpen ? "scale(calc(1 - var(--bg-scale) * (1 - var(--drag-p, 0))))" : "scale(1)",
          transitionProperty: "transform",
          transitionDuration: sheetOpen ? "var(--dur-sheet-open)" : "var(--dur-sheet-close)",
          transitionTimingFunction: sheetOpen ? "var(--ease-spring)" : "var(--ease-sheet-close)",
        }}
      >
        <main className={`min-h-0 flex-1 ${isWrapped ? "overflow-hidden" : "overflow-y-auto"}`}>
          <div key={pathname} className={pageClass}>
            <Suspense fallback={null}>
            <Routes>
              <Route path="/" element={<Navigate to="/home" replace />} />
              <Route path="/home" element={<Home />} />
              <Route path="/local" element={<Local />} />
              <Route path="/playlists" element={<Playlists />} />
              <Route path="/playlist/:name" element={<Playlist />} />
              <Route path="/download" element={<Download />} />
              <Route path="/search" element={<Search />} />
              <Route path="/create" element={<Create />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/wrapped" element={<Wrapped />} />
              <Route path="*" element={<div className="p-5 text-viola-muted">Yakında</div>} />
            </Routes>
            </Suspense>
          </div>
        </main>
        {!isWrapped && <PeerStrip />}
        {!isWrapped && <MiniLayer onOpen={() => setPlayerOpen(true)} />}
        {!isWrapped && <TabBar tabs={tabs} active={pathname} onSelect={navigate} />}
      </div>

      <SheetLayer open={sheetOpen} onClose={() => setPlayerOpen(false)} onQueue={() => setQueueOpen(true)} onAod={() => setAodOpen(true)} />
      {aodOpen && now !== null && <AodScreen onClose={() => setAodOpen(false)} />}
      <QueueSheet open={queueOpen && sheetOpen} onClose={() => setQueueOpen(false)} />
      <GlobalPairDialog />
      <SendToPcSheet />
    </div>
  );
}

export function App() {
  return (
    <SettingsProvider>
      <PlayerProvider>
        <BrowserRouter>
          <TrackMenuProvider>
            <Shell />
          </TrackMenuProvider>
        </BrowserRouter>
      </PlayerProvider>
    </SettingsProvider>
  );
}
