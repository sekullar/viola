/** Çalan şarkı satırında yaşayan üçlü ekolayzer çubuğu. */
export function EqBars({ playing, className = "" }: { playing: boolean; className?: string }) {
  return (
    <span className={`inline-flex h-3.5 items-end gap-[2.5px] ${className}`} aria-hidden>
      <span
        className={`w-[2.5px] rounded-full bg-viola-primary ${playing ? "viola-eq-bar" : ""}`}
        style={{ height: playing ? "100%" : "45%", animationDelay: "0ms" }}
      />
      <span
        className={`w-[2.5px] rounded-full bg-viola-primary ${playing ? "viola-eq-bar" : ""}`}
        style={{ height: playing ? "100%" : "80%", animationDelay: "260ms" }}
      />
      <span
        className={`w-[2.5px] rounded-full bg-viola-primary ${playing ? "viola-eq-bar" : ""}`}
        style={{ height: playing ? "100%" : "55%", animationDelay: "520ms" }}
      />
    </span>
  );
}
