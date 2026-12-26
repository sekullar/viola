import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";

type Props = {
  /** 0..1 gerçek konum. */
  value: number;
  /** Bırakılınca ya da çubuğa dokunulunca çağrılır (0..1). */
  onSeek: (fraction: number) => void;
  /** Sürüklerken anlık değer (yoksa null). Zaman etiketini güncellemek için. */
  onScrub?: (fraction: number | null) => void;
  /** Ekran okuyucu için konum metni (örn. "1:23 / 3:45"). */
  valueText?: string;
  /** Ekran okuyucu adı; varsayılan "İlerleme". */
  label?: string;
};

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/**
 * Sürüklenebilir ilerleme çubuğu. Dolgu scaleX ile çizilir; sürüklerken çubuk kalınlaşır (transform).
 * Üst katmandaki sheet sürüklemesiyle çakışmaması için pointerdown yukarı yayılmaz.
 */
export function SeekBar({ value, onSeek, onScrub, valueText, label = "İlerleme" }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [local, setLocal] = useState<number | null>(null);
  const [active, setActive] = useState(false);

  // Bırakıldıktan sonra gerçek konum bırakılan yere yetişene kadar çubuk orada bekler. Sarma işlenmeden önce gelen
  // eski bir ilerleme olayı çubuğu geri sıçratmasın diye yalnızca yakın bir değer gelince bırakılır.
  useEffect(() => {
    if (!dragging.current && local !== null && Math.abs(value - local) < 0.02) setLocal(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  // Sarma hiç gerçekleşmezse (süre bilinmiyor vb.) çubuk gerçek konuma döner.
  useEffect(() => {
    if (active || local === null) return;
    const t = setTimeout(() => setLocal(null), 1500);
    return () => clearTimeout(t);
  }, [active, local]);

  const fractionAt = (e: RPointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return clamp((e.clientX - r.left) / r.width);
  };

  const shown = local ?? clamp(value);

  return (
    <div
      ref={ref}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(shown * 100)}
      aria-valuetext={valueText}
      tabIndex={0}
      className="relative -my-4 w-full py-4"
      style={{ touchAction: "none" }}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" || e.key === "ArrowUp" ? 0.05 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -0.05 : 0;
        if (!step) return;
        e.preventDefault();
        const f = clamp(shown + step);
        setLocal(f);
        onSeek(f);
      }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (!e.isPrimary) return;
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        setActive(true);
        const f = fractionAt(e);
        setLocal(f);
        onScrub?.(f);
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return;
        const f = fractionAt(e);
        setLocal(f);
        onScrub?.(f);
      }}
      onPointerUp={(e) => {
        if (!dragging.current) return;
        dragging.current = false;
        setActive(false);
        const f = fractionAt(e);
        setLocal(f);
        onScrub?.(null);
        onSeek(f);
      }}
      onPointerCancel={() => {
        dragging.current = false;
        setActive(false);
        setLocal(null);
        onScrub?.(null);
      }}
    >
      {/* Çizgi: ince, yuvarlak; dolgu birincil renkten açık tona akan degrade ve hafif ışıma. Sürüklerken kalınlaşır. */}
      <div
        className="relative h-[5px] w-full rounded-full"
        style={{
          background: "color-mix(in oklab, var(--color-viola-text) 14%, transparent)",
          boxShadow: "inset 0 0 0 0.5px color-mix(in oklab, var(--color-viola-text) 10%, transparent)",
          transform: active ? "scaleY(1.9)" : "scaleY(1)",
          transition: "transform 220ms var(--ease-out-strong)",
        }}
      >
        <div
          className="h-full w-full origin-left rounded-full"
          style={{
            transform: `scaleX(${shown})`,
            background: "linear-gradient(90deg, var(--color-viola-primary), color-mix(in oklab, var(--color-viola-primary) 55%, white))",
            boxShadow: "0 0 12px color-mix(in oklab, var(--color-viola-primary) 70%, transparent)",
          }}
        />
      </div>
      {/* Tutamaç: hep görünür küçük bir nokta; dokununca büyür ve ışır. */}
      <div
        className="pointer-events-none absolute top-1/2 rounded-full bg-viola-text"
        style={{
          left: `${shown * 100}%`,
          width: 14,
          height: 14,
          marginLeft: -7,
          boxShadow: active
            ? "0 0 0 6px color-mix(in oklab, var(--color-viola-primary) 35%, transparent), 0 2px 10px rgba(0,0,0,.5)"
            : "0 0 0 3px color-mix(in oklab, var(--color-viola-primary) 28%, transparent), 0 1px 6px rgba(0,0,0,.45)",
          transform: `translateY(-50%) scale(${active ? 1.35 : 0.72})`,
          transition: "transform 220ms var(--ease-out-strong), box-shadow 220ms var(--ease-out-strong)",
        }}
      />
    </div>
  );
}
