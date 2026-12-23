import { useEffect, useState, type CSSProperties } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { SettingsProvider } from "../../../mobile/src/settings";
import { PlayerProvider, usePlayer } from "../../../mobile/src/player/PlayerProvider";
import { TrackMenuProvider } from "../../../mobile/src/components/TrackMenu";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { PlayerBar } from "./PlayerBar";
import { RightPanel } from "./RightPanel";
import { NowPlayingStage } from "./NowPlayingStage";
import { PeerStrip } from "./components/PeerStrip";
import { WINDOW_BAR_HEIGHT, WindowTitleBar, isWindowsTauri } from "./WindowTitleBar";
import { DesktopHome } from "./views/DesktopHome";
import { DesktopSearch } from "./views/DesktopSearch";
import { DesktopLocal } from "./views/DesktopLocal";
import { DesktopDownload } from "./views/DesktopDownload";
import { DesktopPlaylists } from "./views/DesktopPlaylists";
import { DesktopPlaylist } from "./views/DesktopPlaylist";
import { DesktopSettings } from "./views/DesktopSettings";
import type { RightPanelTab } from "./types";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  return false;
}

function isInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (isEditableTarget(target)) return true;
  const tag = target.tagName;
  if (tag === "BUTTON" || tag === "A") return true;
  const role = target.getAttribute("role");
  if (role === "slider" || role === "switch" || role === "button" || role === "tab") return true;
  return false;
}

function DesktopShell() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { now, library, toggle, next, previous, playTrack } = usePlayer();

  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1280 : false,
  );
  const [panelTab, setPanelTab] = useState<RightPanelTab>("queue");
  const [stageOpen, setStageOpen] = useState(false);
  const [searchFocusNonce, setSearchFocusNonce] = useState(0);

  const effectiveStageOpen = stageOpen && now !== null;

  const handleSelectPanelTab = (tab: RightPanelTab) => {
    if (panelOpen && panelTab === tab) {
      setPanelOpen(false);
    } else {
      setPanelTab(tab);
      setPanelOpen(true);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;

      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setStageOpen(false);
        navigate("/search");
        setSearchFocusNonce((n) => n + 1);
        return;
      }

      if (e.key === "Escape" && effectiveStageOpen) {
        e.preventDefault();
        setStageOpen(false);
        return;
      }

      if (mod && e.key === "ArrowRight") {
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        if (now) next();
        return;
      }

      if (mod && e.key === "ArrowLeft") {
        if (isEditableTarget(e.target)) return;
        e.preventDefault();
        if (now) previous();
        return;
      }

      if (e.code === "Space" && !mod && !e.altKey && !e.shiftKey) {
        if (isInteractiveControl(e.target)) return;
        e.preventDefault();
        if (now) toggle();
        else if (library.length > 0) playTrack(0);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, effectiveStageOpen, now, next, previous, toggle, library.length, playTrack]);

  const showWindowBar = isWindowsTauri();

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden bg-[#0a0a0c] text-viola-text"
      style={
        {
          "--viola-titlebar-h": showWindowBar ? `${WINDOW_BAR_HEIGHT}px` : "0px",
        } as CSSProperties
      }
    >
      {showWindowBar && <WindowTitleBar />}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />

        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#101013]">
          <TopBar panelOpen={panelOpen} onTogglePanel={() => setPanelOpen((v) => !v)} />

          <main className="viola-scroll min-h-0 flex-1 overflow-y-auto">
            <div key={pathname}>
              <Routes>
                <Route path="/" element={<Navigate to="/home" replace />} />
                <Route path="/home" element={<DesktopHome />} />
                <Route path="/search" element={<DesktopSearch focusNonce={searchFocusNonce} />} />
                <Route path="/local" element={<DesktopLocal />} />
                <Route path="/download" element={<DesktopDownload />} />
                <Route path="/playlists" element={<DesktopPlaylists />} />
                <Route path="/liked" element={<DesktopPlaylist forceLiked />} />
                <Route path="/playlist/:name" element={<DesktopPlaylist />} />
                <Route path="/settings" element={<DesktopSettings />} />
                <Route path="*" element={<Navigate to="/home" replace />} />
              </Routes>
            </div>
          </main>

          <PeerStrip />
        </div>

        <RightPanel
          open={panelOpen}
          tab={panelTab}
          onTabChange={setPanelTab}
          onClose={() => setPanelOpen(false)}
          suspendVisualizer={effectiveStageOpen}
        />
      </div>

      <PlayerBar
        panelOpen={panelOpen}
        panelTab={panelTab}
        onSelectPanelTab={handleSelectPanelTab}
        onOpenStage={() => now && setStageOpen(true)}
      />

      <NowPlayingStage open={effectiveStageOpen} onClose={() => setStageOpen(false)} />
    </div>
  );
}

export function DesktopApp() {
  return (
    <SettingsProvider>
      <PlayerProvider>
        <BrowserRouter>
          <TrackMenuProvider>
            <DesktopShell />
          </TrackMenuProvider>
        </BrowserRouter>
      </PlayerProvider>
    </SettingsProvider>
  );
}
