import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const SWAP_MS = 560; // .viola-swap-* süreleriyle aynı

type Props = {
  /** Değişince eski içerik altta sönerken yenisi yaylanarak gelir. */
  id: string;
  children: ReactNode;
  /** "text": hafif kayma; "cover": yalnız opaklık (kutunun kenarı açılmaz). */
  kind?: "text" | "cover";
  className?: string;
};

/** Çapraz geçiş: şarkı ya da çıkış cihazı değişince eski ve yeni içerik kısa süre birlikte durur. */
export function Swap({ id, children, kind = "text", className = "" }: Props) {
  const last = useRef({ id, node: children });
  const [leaving, setLeaving] = useState<ReactNode | null>(null);
  const [animated, setAnimated] = useState(false);

  useLayoutEffect(() => {
    if (last.current.id === id) return;
    setLeaving(last.current.node);
    setAnimated(true);
    const t = setTimeout(() => {
      setLeaving(null);
      setAnimated(false);
    }, SWAP_MS);
    return () => clearTimeout(t);
  }, [id]);
  useEffect(() => {
    last.current = { id, node: children };
  });

  // Yeni kapak varsa eskisi altta tam opak kalır (geçişte kutunun zemini parlamaz); yoksa eskisi söner.
  const outClass = kind === "cover" ? (children ? "" : "viola-swap-cover-out") : "viola-swap-out";
  return (
    <div className={`relative ${className}`}>
      {leaving && (
        <div aria-hidden className={`pointer-events-none absolute inset-0 ${outClass}`}>
          {leaving}
        </div>
      )}
      <div key={id} className={`relative h-full w-full ${animated ? (kind === "cover" ? "viola-swap-cover-in" : "viola-swap-in") : ""}`}>
        {children}
      </div>
    </div>
  );
}
