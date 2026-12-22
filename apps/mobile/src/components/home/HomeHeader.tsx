import { SearchIcon } from "@viola/ui";
import { SettingsIcon } from "./icons";

type Props = {
  onSearch: () => void;
  onSettings: () => void;
};

/** 56px üst bar: başlık + kütüphane arama ve ayarlar ikonları. */
export function HomeHeader({ onSearch, onSettings }: Props) {
  return (
    <header className="pt-[var(--viola-safe-top)]">
      <div className="flex h-14 items-center justify-between px-4">
        <h1 className="font-display text-[28px] font-bold leading-none text-viola-text">Anasayfa</h1>
        <div className="-mr-2.5 flex items-center">
          <button
            type="button"
            aria-label="Kütüphanede ara"
            onClick={onSearch}
            className="home-press flex h-11 w-11 items-center justify-center rounded-xl text-viola-text/80"
          >
            <SearchIcon width={24} height={24} />
          </button>
          <button
            type="button"
            aria-label="Ayarlar"
            onClick={onSettings}
            className="home-press flex h-11 w-11 items-center justify-center rounded-xl text-viola-text/80"
          >
            <SettingsIcon width={24} height={24} />
          </button>
        </div>
      </div>
    </header>
  );
}
