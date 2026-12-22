import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { usePlayer } from "../player/PlayerProvider";
import { loadCovers, repairCovers } from "../player/lists";
import { useHomeData } from "../player/stats";
import { LIKED_NAME, useUserCovers } from "../player/userData";
import "../components/home/home.css";
import { HomeHeader } from "../components/home/HomeHeader";
import { MixSection } from "../components/home/MixSection";
import { MOCK_HOME } from "../components/home/mock";
import { PlaylistsSection } from "../components/home/PlaylistsSection";
import { QuickGrid } from "../components/home/QuickGrid";
import { RecentCarousel } from "../components/home/RecentCarousel";
import { ResumeCard } from "../components/home/ResumeCard";
import { SearchBar } from "../components/home/SearchBar";
import { WrappedBanner } from "../components/home/WrappedBanner";

// Ardışık giriş (.home-enter) yalnızca oturumdaki ilk Anasayfa mount'ında oynar.
let didEnter = false;

export function Home() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isMock = searchParams.get("mock") === "1";

  const [animateEnter] = useState(() => !didEnter);
  useEffect(() => {
    didEnter = true;
  }, []);

  const {
    library,
    playlists,
    current,
    mediaId,
    playing,
    playList,
  } = usePlayer();

  const realData = useHomeData();
  const data = isMock ? MOCK_HOME : realData;

  const [covers, setCovers] = useState(loadCovers);
  const userCovers = useUserCovers();
  useEffect(() => repairCovers(() => setCovers(loadCovers())), []);

  // Uygulama arka plana geçince ekolayzer animasyonunu durdur.
  const [docHidden, setDocHidden] = useState(() => (typeof document !== "undefined" ? document.hidden : false));
  useEffect(() => {
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  const shortcutCovers = useMemo(() => {
    const likedList = playlists.find((p) => p.kind === "liked");
    const firstDownloaded = library.find(
      (t) => (t.path ?? "").includes("İndirilenler/") || (t.path ?? "").includes("Viola/"),
    );
    return {
      liked: likedList?.tracks[0]?.uri,
      recentlyAdded: data.recentlyAdded[0]?.uri,
      downloaded: firstDownloaded?.uri,
      local: library[0]?.uri,
    };
  }, [playlists, library, data.recentlyAdded]);

  const wrappedCoverUris = useMemo(() => {
    const uris: string[] = [];
    const seen = new Set<string>();
    const add = (uri?: string) => {
      if (!uri || seen.has(uri) || uris.length >= 4) return;
      seen.add(uri);
      uris.push(uri);
    };
    for (const item of data.recent) add(item.uri);
    for (const mix of data.mixes) {
      for (const track of mix.tracks) add(track.uri);
    }
    for (const track of data.recentlyAdded) add(track.uri);
    return uris;
  }, [data.recent, data.mixes, data.recentlyAdded]);

  // Devam et: yalnızca mini player'daki şarkıdan farklıysa göster; kapanırken 180ms solup unmount olsun.
  const activeTrackId = current?.id ?? (mediaId || null);
  const showResume = Boolean(data.resume && data.resume.track.id !== activeTrackId);
  const [renderedResume, setRenderedResume] = useState(() => (showResume ? data.resume : null));
  const [resumeExiting, setResumeExiting] = useState(false);

  useEffect(() => {
    if (showResume && data.resume) {
      setRenderedResume(data.resume);
      setResumeExiting(false);
    } else if (renderedResume && !resumeExiting) {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reduced) {
        setRenderedResume(null);
      } else {
        setResumeExiting(true);
      }
    }
  }, [showResume, data.resume, renderedResume, resumeExiting]);

  useEffect(() => {
    if (!resumeExiting) return;
    const timer = window.setTimeout(() => {
      setRenderedResume(null);
      setResumeExiting(false);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [resumeExiting]);

  const hasRecent = data.recent.length > 0;
  const hasMixes = data.mixes.some((m) => m.tracks.length > 0);
  const isEmpty =
    !isMock &&
    library.length === 0 &&
    playlists.length === 0 &&
    data.totalPlays === 0 &&
    !data.resume &&
    !hasRecent &&
    !hasMixes;

  const handleResumePlay = () => {
    if (!renderedResume || resumeExiting) return;
    playList([renderedResume.track], 0);
  };

  const handleRecentlyAdded = () => {
    if (data.recentlyAdded.length > 0) {
      playList(data.recentlyAdded, 0);
    } else {
      navigate("/local");
    }
  };

  const handleOpenWrapped = () => {
    navigate(`/wrapped?p=week${isMock ? "&mock=1" : ""}`);
  };

  // Görünür bölümler için ardışık giriş sırası (40ms aralıkla).
  let step = 0;
  const searchStep = step++;
  const shortcutsStep = step++;
  const resumeStep = renderedResume ? step++ : 0;
  const recentStep = hasRecent ? step++ : 0;
  const mixesStep = hasMixes ? step++ : 0;
  const playlistsStep = !isEmpty ? step++ : 0;
  const emptyStep = isEmpty ? step++ : 0;
  const wrappedStep = step++;

  return (
    <div
      className={`flex flex-col pb-4 ${docHidden ? "home-paused" : ""} ${
        animateEnter ? "" : "home-no-enter"
      }`}
    >
      {/* 1. Üst bar */}
      <HomeHeader
        onSearch={() => navigate("/search")}
        onSettings={() => navigate("/settings")}
      />

      {/* 2. Tek satır arama & şarkı tanıma */}
      <SearchBar
        staggerIndex={searchStep}
        onSearch={() => navigate("/download")}
        onRecognize={() => navigate("/download?recognize=1")}
      />

      {/* 3. 2×2 Kısayollar */}
      <QuickGrid
        staggerIndex={shortcutsStep}
        covers={shortcutCovers}
        onLiked={() => navigate(`/playlist/${encodeURIComponent(LIKED_NAME)}`)}
        onRecentlyAdded={handleRecentlyAdded}
        onDownloaded={() => navigate("/download")}
        onLocal={() => navigate("/local")}
      />

      {/* 4. Devam et (mini player'daki şarkıdan farklıysa) */}
      {renderedResume && (
        <ResumeCard
          staggerIndex={resumeStep}
          track={renderedResume.track}
          positionMs={renderedResume.positionMs}
          exiting={resumeExiting}
          onPlay={handleResumePlay}
        />
      )}

      {/* 9. Boş kütüphane durumu */}
      {isEmpty && (
        <p
          className="home-enter mt-8 px-4 text-[14px] font-normal text-viola-text/60"
          style={{ "--s": emptyStep } as CSSProperties}
        >
          Henüz müzik yok. İndir sekmesinden ekle.
        </p>
      )}

      {/* 5. Son çalınanlar */}
      {hasRecent && (
        <RecentCarousel
          staggerIndex={recentStep}
          items={data.recent}
          currentId={current?.id ?? null}
          mediaId={mediaId}
          playing={playing}
          onPlayTrack={(_track, allPlayable, index) => playList(allPlayable, index)}
        />
      )}

      {/* 6. Mixler */}
      {hasMixes && (
        <MixSection
          staggerIndex={mixesStep}
          mixes={data.mixes}
          onPlayMix={(tracks) => playList(tracks, 0)}
        />
      )}

      {/* 7. Listelerin */}
      {!isEmpty && (
        <PlaylistsSection
          staggerIndex={playlistsStep}
          playlists={playlists}
          covers={covers}
          userCovers={userCovers}
          onSelect={(name) => navigate(`/playlist/${encodeURIComponent(name)}`)}
          onSeeAll={() => navigate("/playlists")}
          onCreate={() => navigate("/create")}
        />
      )}

      {/* 8. Wrapped */}
      <WrappedBanner
        staggerIndex={wrappedStep}
        ready={data.wrappedReady}
        coverUris={wrappedCoverUris}
        onOpen={handleOpenWrapped}
      />
    </div>
  );
}
