import { Button, CloseIcon, SearchIcon } from "@viola/ui";
import { LinkIcon, MicIcon, WaveformIcon } from "./icons";

type Props = {
  value: string;
  onChange: (value: string) => void;
  isLink: boolean;
  resolving: boolean;
  onPaste: () => void;
  onResolveLink: () => void;
  onSubmitSearch: () => void;
  onOpenRecognize: () => void;
};

/**
 * Tek akıllı giriş alanı: şarkı adı yazılırsa otomatik arama yapar,
 * `http` ile başlayan bağlantı yapıştırılırsa mevcut link çözme akışına geçer.
 * Altında belirgin "Şarkıyı tanı" düğmesi bulunur.
 */
export function SearchBox({
  value,
  onChange,
  isLink,
  resolving,
  onPaste,
  onResolveLink,
  onSubmitSearch,
  onOpenRecognize,
}: Props) {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    if (isLink) onResolveLink();
    else onSubmitSearch();
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-stretch gap-2">
        <div className="relative flex min-h-12 min-w-0 flex-1 items-center rounded-viola-card border border-viola-border bg-viola-surface focus-within:border-viola-primary">
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute left-3.5 flex items-center ${
              isLink ? "text-viola-primary" : "text-viola-muted"
            }`}
          >
            {isLink ? <LinkIcon width={18} height={18} /> : <SearchIcon width={18} height={18} />}
          </span>
          <input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Şarkı adı yaz veya link yapıştır"
            aria-label="Şarkı ara veya Spotify ya da YouTube bağlantısı yapıştır"
            inputMode={isLink ? "url" : "search"}
            enterKeyHint={isLink ? "go" : "search"}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className={`min-h-12 w-full min-w-0 bg-transparent py-3 pl-10 text-sm text-viola-text placeholder:text-viola-dim outline-none ${
              value ? "pr-11" : "pr-3.5"
            }`}
          />
          {value && (
            <button
              type="button"
              aria-label="Aramayı temizle"
              onClick={() => onChange("")}
              className="viola-press absolute right-0.5 flex h-11 w-11 items-center justify-center rounded-full text-viola-muted"
            >
              <CloseIcon width={16} height={16} />
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label="Panodan yapıştır"
          onClick={onPaste}
          className="viola-press flex min-h-12 min-w-[44px] shrink-0 items-center justify-center rounded-viola-card border border-viola-border bg-viola-surface px-4 text-sm font-medium text-viola-muted"
        >
          Yapıştır
        </button>
      </div>

      {isLink && (
        <Button onClick={onResolveLink} disabled={resolving || !value.trim()}>
          {resolving ? "Çözümleniyor…" : "İndir"}
        </Button>
      )}

      <button
        type="button"
        onClick={onOpenRecognize}
        aria-label="Şarkıyı tanı"
        className="viola-press-soft flex min-h-[56px] w-full items-center gap-3.5 rounded-viola-control border border-viola-mini-border bg-viola-mini-bg px-4 py-3 text-left"
      >
        <span
          aria-hidden="true"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-viola-primary text-white"
        >
          <MicIcon width={20} height={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold leading-tight text-viola-text">Şarkıyı tanı</span>
          <span className="mt-0.5 block truncate text-xs text-white/60">Etrafında çalan müziği dinleyip bul</span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-viola-primary">
          <WaveformIcon width={20} height={20} />
        </span>
      </button>
    </div>
  );
}
