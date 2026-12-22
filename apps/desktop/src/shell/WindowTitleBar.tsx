import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ViolaMark } from "./icons";

export const WINDOW_BAR_HEIGHT = 36;

export function isWindowsTauri(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window &&
    navigator.userAgent.includes("Windows")
  );
}

export function WindowTitleBar() {
  const show = isWindowsTauri();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!show) return;
    const win = getCurrentWindow();
    let active = true;
    let unlisten: (() => void) | undefined;

    const syncMaximized = () => {
      void win
        .isMaximized()
        .then((v) => {
          if (active) setMaximized(v);
        })
        .catch(() => {});
    };

    syncMaximized();
    void win
      .onResized(syncMaximized)
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [show]);

  if (!show) return null;

  const handleMinimize = () => {
    void getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    void getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleClose = () => {
    void getCurrentWindow().close().catch(() => {});
  };

  return (
    <div
      className="relative z-[60] flex h-9 shrink-0 select-none items-center justify-between border-b border-white/[0.06] bg-[#0a0a0c]"
      style={{ height: WINDOW_BAR_HEIGHT }}
    >
      <div
        data-tauri-drag-region
        className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3.5"
      >
        <ViolaMark className="pointer-events-none h-4 w-4 shrink-0" />
        <span className="pointer-events-none truncate text-[12px] font-medium text-[#8c8a96]">
          Viola
        </span>
      </div>

      <div className="flex h-full shrink-0 items-stretch">
        <button
          type="button"
          aria-label="Küçült"
          title="Küçült"
          onClick={handleMinimize}
          className="flex w-[46px] items-center justify-center text-[#9c9aa4] transition-colors hover:bg-white/[0.08] hover:text-viola-text active:bg-white/[0.12]"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path d="M1 5h8" stroke="currentColor" strokeWidth="1.1" />
          </svg>
        </button>

        <button
          type="button"
          aria-label={maximized ? "Geri yükle" : "Büyüt"}
          title={maximized ? "Geri yükle" : "Büyüt"}
          onClick={handleToggleMaximize}
          className="flex w-[46px] items-center justify-center text-[#9c9aa4] transition-colors hover:bg-white/[0.08] hover:text-viola-text active:bg-white/[0.12]"
        >
          {maximized ? (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
              <path
                d="M3 3V1.5h5.5V7H7"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.1"
              />
              <rect
                x="1.5"
                y="3"
                width="5.5"
                height="5.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.1"
              />
            </svg>
          ) : (
            <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
              <rect
                x="1.5"
                y="1.5"
                width="7"
                height="7"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.1"
              />
            </svg>
          )}
        </button>

        <button
          type="button"
          aria-label="Kapat"
          title="Kapat"
          onClick={handleClose}
          className="flex w-[46px] items-center justify-center text-[#9c9aa4] transition-colors hover:bg-[#c42b1c] hover:text-white active:bg-[#b12316]"
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
            <path
              d="M1.5 1.5l7 7M8.5 1.5l-7 7"
              stroke="currentColor"
              strokeWidth="1.15"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </div>
    </div>
  );
}
