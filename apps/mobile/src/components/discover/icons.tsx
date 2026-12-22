import type { SVGProps } from "react";
import "./discover.css";

type P = SVGProps<SVGSVGElement>;
const stroke = (p: P) => ({
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  ...p,
});

export const MicIcon = (p: P) => (
  <svg {...stroke(p)}>
    <rect x="9" y="2.5" width="6" height="11" rx="3" />
    <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5v3M8.5 21.5h7" />
  </svg>
);

export const MicOffIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M9 5.5V5a3 3 0 0 1 6 0v5.5M5 11.5a7 7 0 0 0 11.2 5.6M19 11.5a7 7 0 0 1-.4 2.3M12 18.5v3M8.5 21.5h7M3 3l18 18" />
  </svg>
);

export const WaveformIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />
  </svg>
);

export const LinkIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.7 5.2" />
    <path d="M14 11a5 5 0 0 0-7.07 0l-2.12 2.12a5 5 0 0 0 7.07 7.07l1.4-1.4" />
  </svg>
);

export const MusicNoteIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M9 18V6l11-2v12" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="17.5" cy="16" r="2.5" />
  </svg>
);

export const AlertCircleIcon = (p: P) => (
  <svg {...stroke(p)}>
    <circle cx="12" cy="12" r="9.5" />
    <path d="M12 7.5v5.5M12 16.5h.01" />
  </svg>
);

export const SpinnerIcon = (p: P) => (
  <svg {...stroke(p)} className={`viola-spin ${p.className ?? ""}`}>
    <circle cx="12" cy="12" r="9" opacity="0.22" />
    <path d="M21 12a9 9 0 0 0-9-9" />
  </svg>
);

/** Çalan arama sonucu satırında görünen 3 çubuklu ekolayzer göstergesi (yalnızca transform). */
export function EqualizerBars({ playing, className = "" }: { playing: boolean; className?: string }) {
  const paused = playing ? "" : "viola-eq-paused";
  return (
    <span aria-hidden="true" className={`inline-flex h-4 items-end gap-[2.5px] ${className}`}>
      <span
        className={`viola-eq-bar viola-eq-bar-1 h-full w-[3px] rounded-full bg-current ${paused}`}
        style={{ transform: playing ? undefined : "scaleY(0.45)" }}
      />
      <span
        className={`viola-eq-bar viola-eq-bar-2 h-full w-[3px] rounded-full bg-current ${paused}`}
        style={{ transform: playing ? undefined : "scaleY(0.85)" }}
      />
      <span
        className={`viola-eq-bar viola-eq-bar-3 h-full w-[3px] rounded-full bg-current ${paused}`}
        style={{ transform: playing ? undefined : "scaleY(0.6)" }}
      />
    </span>
  );
}
