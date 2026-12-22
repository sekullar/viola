type Props = { value: number; height?: number; className?: string };

/** value: 0..1. Genişlik yerine scaleX kullanır -> repaint yok, sadece compositor. */
export function ProgressBar({ value, height = 4, className = "" }: Props) {
  const v = Math.min(1, Math.max(0, value));
  return (
    <div
      className={`w-full overflow-hidden rounded-full bg-viola-track/60 ${className}`}
      style={{ height }}
      role="progressbar"
      aria-valuenow={Math.round(v * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full w-full origin-left rounded-full bg-viola-primary"
        style={{ transform: `scaleX(${v})` }}
      />
    </div>
  );
}
