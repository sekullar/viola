import type { SVGProps } from "react";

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

export const SparklesIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
    <path d="M19.5 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8z" strokeWidth={1.7} />
  </svg>
);

export const FlameIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M12.3 3.2c.4 3-1.7 4.7-2.7 6.3-1 1.5-.8 3.2.4 4.3-.4-1.3.4-2.4 1.6-2.8-.2 2.2 1.7 3.2 1.7 5.2a3.8 3.8 0 0 1-7.6.2c0-2.6 1.6-4.7 3.2-6.8 1.3-1.8 2.6-3.7 3.4-6.4z" />
    <path d="M15.4 9.5c2 1.9 3.1 4.1 3.1 6.5a6.5 6.5 0 0 1-13 0" />
  </svg>
);

export const MusicNoteIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M9 18V6l11-2v12" />
    <circle cx="6.5" cy="18" r="2.5" />
    <circle cx="17.5" cy="16" r="2.5" />
  </svg>
);
