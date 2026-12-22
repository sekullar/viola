import { useMemo, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import { HeartIcon, ListIcon, PlaylistCard } from "@viola/ui";
import { usePlayer } from "../player/PlayerProvider";
import { coverSrc, loadCovers } from "../player/lists";
import { useUserCovers } from "../player/userData";

/** Playlist sekmesi: indirilen playlist/albümler (Müzik/Viola/İndirilenler/<ad>/). */
export function Playlists() {
  const navigate = useNavigate();
  const { playlists } = usePlayer();
  const covers = useMemo(loadCovers, []);
  const userCovers = useUserCovers();

  return (
    <div className="flex flex-col px-5 pb-8 pt-[calc(var(--viola-safe-top)+1rem)]">
      <h1 className="mb-1 font-display text-3xl font-bold tracking-tight">Playlist</h1>
      <p className="mb-5 text-sm text-viola-dim">Beğendiklerin, kendi listelerin ve indirdiklerin</p>
      {playlists.length === 0 ? (
        <p className="py-10 text-center text-sm text-viola-muted">
          Henüz playlist yok. Oluştur sekmesinden kendi listeni yap ya da İndir sekmesinden bir Spotify veya YouTube playlist bağlantısı yapıştır.
        </p>
      ) : (
        <div className="grid grid-cols-2 justify-items-center gap-3">
          {playlists.map((p, i) => (
            <div key={p.name} className="viola-stagger" style={{ "--i": Math.min(i, 13) } as CSSProperties}>
              <PlaylistCard
                title={p.name}
                cover={p.kind === "user" ? userCovers[p.name] : coverSrc(covers[p.name])}
                fallback={
                  p.kind === "liked" ? (
                    <HeartIcon width={56} height={56} className="text-viola-primary" />
                  ) : (
                    <ListIcon width={48} height={48} className="text-viola-muted" />
                  )
                }
                onClick={() => navigate(`/playlist/${encodeURIComponent(p.name)}`)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
