import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CoverCollage } from "./TrackCover";

type Props = {
  staggerIndex: number;
  ready: boolean;
  coverUris: string[];
  onOpen: () => void;
};

/** ISO 8601 hafta anahtarı: wrapped-seen-YYYY-Www */
function getIsoWeekKey(now = new Date()): string {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `wrapped-seen-${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function isWrappedSeen(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function markWrappedSeen(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // Depolama erişilemiyorsa sessizce geç.
  }
}

/**
 * Wrapped giriş bölümü:
 * - Hazır değilken: 56px tek satır, tıklanamaz ve soluk.
 * - Hazırsa: ilk 4 şarkı kapağından kolajlı ~160px banner; varsayılan olarak haftalık özeti açar.
 */
export function WrappedBanner({ staggerIndex, ready, coverUris, onOpen }: Props) {
  const [weekKey] = useState(getIsoWeekKey);
  const [animateCollage, setAnimateCollage] = useState(() => ready && !isWrappedSeen(weekKey));
  const markedRef = useRef(false);

  useEffect(() => {
    if (!ready || markedRef.current) return;
    markedRef.current = true;
    if (!isWrappedSeen(weekKey)) {
      setAnimateCollage(true);
      markWrappedSeen(weekKey);
    }
  }, [ready, weekKey]);

  return (
    <section
      aria-label="Wrapped"
      className="home-enter mt-8 px-4 pb-6"
      style={{ "--s": staggerIndex } as CSSProperties}
    >
      {!ready ? (
        <div
          aria-disabled="true"
          className="flex h-14 items-center rounded-xl bg-viola-surface px-4"
        >
          <span className="text-[13px] font-medium text-viola-text/45">
            Wrapped · biraz daha dinle
          </span>
        </div>
      ) : (
        <button
          type="button"
          aria-label="Haftalık Wrapped özetini aç"
          onClick={onOpen}
          className="home-press flex h-[160px] w-full items-stretch overflow-hidden rounded-xl bg-viola-surface-2 text-left"
        >
          <div className="flex min-w-0 flex-1 flex-col justify-between p-4">
            <div>
              <p className="text-[12px] font-normal text-viola-text/60">Wrapped</p>
              <p className="mt-1 font-display text-[18px] font-bold leading-snug text-viola-text">
                Haftalık özetin hazır
              </p>
            </div>
            <span className="inline-flex h-9 w-fit items-center rounded-lg bg-viola-text px-4 text-[13px] font-semibold text-viola-bg">
              Aç
            </span>
          </div>

          <CoverCollage
            uris={coverUris}
            size={160}
            animateCells={animateCollage}
            className="h-[160px] w-[160px] rounded-none"
          />
        </button>
      )}
    </section>
  );
}
