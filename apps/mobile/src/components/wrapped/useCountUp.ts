import { useEffect, useState } from "react";

/**
 * Sayıyı 0'dan hedefe yumuşakça yukarı sayar (requestAnimationFrame).
 * Duraklatıldığında (basılı tutma / document.hidden) kaldığı yerde bekler,
 * unmount'ta rAF'ı temizler, prefers-reduced-motion'da hedefi doğrudan gösterir.
 */
export function useCountUp(target: number, active: boolean, paused: boolean, durationMs = 1150): number {
  const reduced =
    typeof window !== "undefined" &&
    (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

  const [value, setValue] = useState(() => (reduced || !active ? target : 0));

  useEffect(() => {
    if (!active) return;
    if (reduced || target <= 0) {
      setValue(target);
      return;
    }

    let raf = 0;
    let elapsed = 0;
    let last = performance.now();
    setValue(0);

    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      if (!paused && !document.hidden) {
        elapsed += dt;
        const t = Math.min(1, elapsed / durationMs);
        // easeOutExpo hissi: başta hızlı fırlayıp sonunda yumuşakça oturur
        const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
        setValue(Math.round(target * eased));
        if (t >= 1) return;
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, active, paused, durationMs, reduced]);

  return value;
}
