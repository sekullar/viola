import { useLocation, useNavigate } from "react-router-dom";
import { SearchIcon } from "@viola/ui";
import { ChevronLeftIcon, ChevronRightIcon, PanelRightIcon } from "./icons";

type Props = {
  panelOpen: boolean;
  onTogglePanel: () => void;
};

export function TopBar({ panelOpen, onTogglePanel }: Props) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const onSearchPage = pathname === "/search";

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 border-b border-white/[0.06] bg-[#101013] px-5">
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          aria-label="Geri"
          title="Geri"
          onClick={() => navigate(-1)}
          className="viola-press flex h-8 w-8 items-center justify-center rounded-lg text-[#8c8a96] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
        >
          <ChevronLeftIcon width={17} height={17} />
        </button>
        <button
          type="button"
          aria-label="İleri"
          title="İleri"
          onClick={() => navigate(1)}
          className="viola-press flex h-8 w-8 items-center justify-center rounded-lg text-[#8c8a96] transition-colors hover:bg-white/[0.06] hover:text-viola-text"
        >
          <ChevronRightIcon width={17} height={17} />
        </button>
      </div>

      {!onSearchPage ? (
        <button
          type="button"
          onClick={() => navigate("/search")}
          className="viola-press flex h-8 w-full max-w-[300px] items-center gap-2 rounded-lg border border-white/[0.07] bg-[#16161a] px-3 text-left text-[13px] text-[#7c7a85] transition-colors hover:border-white/[0.13] hover:text-[#b4b2bc]"
        >
          <SearchIcon width={14} height={14} className="shrink-0 text-[#72717b]" />
          <span className="min-w-0 flex-1 truncate">Ara</span>
        </button>
      ) : (
        <div className="flex-1" />
      )}

      <div className="ml-auto flex items-center">
        <button
          type="button"
          aria-label={panelOpen ? "Sağ paneli gizle" : "Sağ paneli aç"}
          aria-pressed={panelOpen}
          title={panelOpen ? "Paneli gizle" : "Paneli aç"}
          onClick={onTogglePanel}
          className={`viola-press flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
            panelOpen
              ? "bg-white/[0.08] text-viola-text"
              : "text-[#8c8a96] hover:bg-white/[0.06] hover:text-viola-text"
          }`}
        >
          <PanelRightIcon width={17} height={17} />
        </button>
      </div>
    </header>
  );
}
