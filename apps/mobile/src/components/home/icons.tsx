import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement>;

const stroke = (p: P) => ({
  width: 24,
  height: 24,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  ...p,
});

export const SettingsIcon = (p: P) => (
  <svg {...stroke(p)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export const MicIcon = (p: P) => (
  <svg {...stroke(p)}>
    <rect x="9" y="2.5" width="6" height="11" rx="3" />
    <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5v3M8.5 21.5h7" />
  </svg>
);

export const ClockIcon = (p: P) => (
  <svg {...stroke(p)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);

export const FolderIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5v-9z" />
  </svg>
);

export const MusicNoteIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M9 18V6l11-2v12" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="17.5" cy="16" r="2.5" />
  </svg>
);

/** Çalan şarkıda görünen 3 çubuklu ekolayzer (yalnızca scaleY transform). */
export function HomeEqualizer({ playing, className = "" }: { playing: boolean; className?: string }) {
  const paused = playing ? "" : "home-eq-paused";
  return (
    <span aria-hidden="true" className={`inline-flex h-3 items-end gap-[2px] ${className}`}>
      <span
        className={`home-eq-bar home-eq-1 h-full w-[2.5px] rounded-full bg-current ${paused}`}
        style={{ transform: playing ? undefined : "scaleY(0.38)" }}
      />
      <span
        className={`home-eq-bar home-eq-2 h-full w-[2.5px] rounded-full bg-current ${paused}`}
        style={{ transform: playing ? undefined : "scaleY(0.82)" }}
      />
      <span
        className={`home-eq-bar home-eq-3 h-full w-[2.5px] rounded-full bg-current ${paused}`}
        style={{ transform: playing ? undefined : "scaleY(0.54)" }}
      />
    </span>
  );
}
