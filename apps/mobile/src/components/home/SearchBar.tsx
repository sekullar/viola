import type { CSSProperties } from "react";
import { SearchIcon } from "@viola/ui";
import { MicIcon } from "./icons";

type Props = {
  staggerIndex: number;
  onSearch: () => void;
  onRecognize: () => void;
};

/** Tek satır (48px) arama ve şarkı tanıma çubuğu. */
export function SearchBar({ staggerIndex, onSearch, onRecognize }: Props) {
  return (
    <div
      className="home-enter mt-2 px-4"
      style={{ "--s": staggerIndex } as CSSProperties}
    >
      <div className="flex h-12 items-center overflow-hidden rounded-xl bg-viola-surface-2">
        <button
          type="button"
          aria-label="Şarkı, sanatçı ara"
          onClick={onSearch}
          className="home-press flex h-full min-w-0 flex-1 items-center gap-2.5 pl-3.5 pr-2 text-left"
        >
          <SearchIcon width={18} height={18} className="shrink-0 text-viola-text/55" />
          <span className="truncate text-[14px] font-normal text-viola-text/60">Şarkı, sanatçı ara</span>
        </button>
        <span aria-hidden="true" className="h-5 w-px shrink-0 bg-viola-text/10" />
        <button
          type="button"
          aria-label="Şarkıyı tanı"
          onClick={onRecognize}
          className="home-press flex h-12 w-12 shrink-0 items-center justify-center text-viola-text/80"
        >
          <MicIcon width={20} height={20} />
        </button>
      </div>
    </div>
  );
}
