import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { DownloadIcon, HeartIcon, HeartOutlineIcon, HomeIcon, ListIcon, PlusSmallIcon, SearchIcon } from "@viola/ui";
import { usePlayer } from "../../../mobile/src/player/PlayerProvider";
import { LIKED_NAME, createList } from "../../../mobile/src/player/userData";
import { useTrackMenu } from "../../../mobile/src/components/TrackMenu";
import { FolderMusicIcon, SettingsIcon, ViolaMark } from "./icons";

type NavItem = {
  path: string;
  label: string;
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  activeIcon?: React.ComponentType<React.SVGProps<SVGSVGElement>>;
};

const PRIMARY_NAV: NavItem[] = [
  { path: "/home", label: "Ana Sayfa", icon: HomeIcon },
  { path: "/search", label: "Ara", icon: SearchIcon },
  { path: "/local", label: "Yerel", icon: FolderMusicIcon },
  { path: "/download", label: "İndir", icon: DownloadIcon },
  { path: "/playlists", label: "Listeler", icon: ListIcon },
  { path: "/liked", label: "Beğenilenler", icon: HeartOutlineIcon, activeIcon: HeartIcon },
];

export function Sidebar() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { playlists } = usePlayer();
  const { toast } = useTrackMenu();

  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");

  const customPlaylists = playlists.filter((p) => p.kind !== "liked");

  const isNavActive = (path: string) => {
    if (path === "/liked") {
      return pathname === "/liked" || pathname === `/playlist/${encodeURIComponent(LIKED_NAME)}`;
    }
    return pathname === path;
  };

  const handleCreate = () => {
    const created = createList(draft);
    if (!created) {
      toast(draft.trim() ? "Bu adda bir liste zaten var" : "Liste adı yaz");
      return;
    }
    setDraft("");
    setCreating(false);
    toast(`"${created}" oluşturuldu`);
    navigate(`/playlist/${encodeURIComponent(created)}`);
  };

  return (
    <aside
      aria-label="Ana gezinme"
      className="flex h-full w-[216px] shrink-0 flex-col border-r border-white/[0.06] bg-[#0b0b0e] lg:w-[236px]"
    >
      <div className="flex h-14 items-center px-4">
        <button
          type="button"
          onClick={() => navigate("/home")}
          className="viola-press flex items-center gap-2.5 rounded-lg px-1 py-1 text-left"
        >
          <ViolaMark className="h-6 w-6 shrink-0" />
          <span className="font-display text-[16px] font-bold tracking-[-0.025em] text-viola-text">
            Viola
          </span>
        </button>
      </div>

      <nav className="flex flex-col gap-0.5 px-2.5 pt-1">
        {PRIMARY_NAV.map((item) => {
          const active = isNavActive(item.path);
          const Icon = active && item.activeIcon ? item.activeIcon : item.icon;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              aria-current={active ? "page" : undefined}
              className={`viola-press relative flex h-9 w-full items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium transition-colors duration-150 ${
                active
                  ? "bg-white/[0.08] text-viola-text"
                  : "text-[#9c9aa4] hover:bg-white/[0.04] hover:text-viola-text"
              }`}
            >
              {active && (
                <span
                  aria-hidden
                  className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-full bg-viola-primary"
                />
              )}
              <Icon
                width={17}
                height={17}
                className={active ? "shrink-0 text-[#d55be6]" : "shrink-0 text-[#72717b]"}
              />
              <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mx-4 my-3.5 h-px bg-white/[0.06]" />

      <div className="flex min-h-0 flex-1 flex-col px-2.5">
        <div className="mb-1 flex items-center justify-between px-3">
          <span className="text-[11.5px] font-semibold text-[#72717b]">Listelerin</span>
          <button
            type="button"
            aria-label="Yeni liste oluştur"
            title="Yeni liste"
            onClick={() => setCreating((v) => !v)}
            className="viola-press flex h-6 w-6 items-center justify-center rounded-md text-[#72717b] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
          >
            <PlusSmallIcon width={15} height={15} />
          </button>
        </div>

        {creating && (
          <div className="mb-2 px-1">
            <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.14] bg-[#141418] p-1 focus-within:border-viola-primary">
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreate();
                  if (e.key === "Escape") {
                    setCreating(false);
                    setDraft("");
                  }
                }}
                placeholder="Liste adı"
                maxLength={60}
                className="min-w-0 flex-1 bg-transparent px-2 py-1 text-[12.5px] text-viola-text placeholder:text-[#72717b] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCreate}
                disabled={!draft.trim()}
                className="viola-press rounded-md bg-viola-primary px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-35"
              >
                Ekle
              </button>
            </div>
          </div>
        )}

        <div className="viola-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
          {customPlaylists.length === 0 ? (
            !creating && (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="viola-press flex h-8 w-full items-center gap-2 rounded-lg px-3 text-left text-[12.5px] text-[#72717b] transition-colors hover:bg-white/[0.04] hover:text-[#b4b2bc]"
              >
                <PlusSmallIcon width={14} height={14} />
                <span>Yeni liste</span>
              </button>
            )
          ) : (
            <ul className="flex flex-col gap-0.5 pb-2">
              {customPlaylists.map((pl) => {
                const targetPath = `/playlist/${encodeURIComponent(pl.name)}`;
                const active = pathname === targetPath;
                return (
                  <li key={pl.name}>
                    <button
                      type="button"
                      onClick={() => navigate(targetPath)}
                      className={`viola-press flex h-8 w-full items-center rounded-lg px-3 text-left text-[13px] transition-colors ${
                        active
                          ? "bg-white/[0.08] font-medium text-viola-text"
                          : "text-[#96949f] hover:bg-white/[0.04] hover:text-viola-text"
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{pl.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="border-t border-white/[0.06] p-2.5">
        <button
          type="button"
          onClick={() => navigate("/settings")}
          aria-current={pathname === "/settings" ? "page" : undefined}
          className={`viola-press relative flex h-9 w-full items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium transition-colors ${
            pathname === "/settings"
              ? "bg-white/[0.08] text-viola-text"
              : "text-[#9c9aa4] hover:bg-white/[0.04] hover:text-viola-text"
          }`}
        >
          {pathname === "/settings" && (
            <span
              aria-hidden
              className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-full bg-viola-primary"
            />
          )}
          <SettingsIcon
            width={17}
            height={17}
            className={pathname === "/settings" ? "text-[#d55be6]" : "text-[#72717b]"}
          />
          <span>Ayarlar</span>
        </button>
      </div>
    </aside>
  );
}
