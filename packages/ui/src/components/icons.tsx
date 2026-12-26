import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement>;
const base = (p: P) => ({ width: 24, height: 24, viewBox: "0 0 24 24", fill: "currentColor", ...p });

/* Yuvarlatılmış üçgen. Ağırlık merkezi kutunun merkezine (12,12) yakın; butonlarda ekstra kaydırma gerekmez. */
export const PlayIcon = (p: P) => (
  <svg {...base(p)}>
    <path d="M8.2 5.2 18.8 12 8.2 18.8Z" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" />
  </svg>
);
export const PauseIcon = (p: P) => (
  <svg {...base(p)}><rect x="5" y="3" width="5" height="18" rx="1.5" /><rect x="14" y="3" width="5" height="18" rx="1.5" /></svg>
);
export const NextIcon = (p: P) => (
  <svg {...base(p)}><path d="M5 4l10 8-10 8z" /><rect x="17.5" y="4" width="2.5" height="16" rx="1.2" /></svg>
);
export const PrevIcon = (p: P) => (
  <svg {...base(p)}><path d="M19 20L9 12l10-8z" /><rect x="4" y="4" width="2.5" height="16" rx="1.2" /></svg>
);
export const HeartIcon = (p: P) => (
  <svg {...base(p)}><path d="M2 9.14C2 14 6.02 16.59 8.96 18.91 10 19.73 11 20.5 12 20.5s2-.77 3.04-1.59C17.98 16.59 22 14 22 9.14S16.5.83 12 5.5C7.5.83 2 4.27 2 9.14" /></svg>
);
export const ChevronDownIcon = (p: P) => (
  <svg {...base(p)} fill="none"><path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
export const HomeIcon = (p: P) => (
  <svg {...base(p)}><path d="M12 2.5 3 10v10a1.5 1.5 0 0 0 1.5 1.5H9v-6h6v6h4.5A1.5 1.5 0 0 0 21 20V10z" /></svg>
);
export const ListIcon = (p: P) => (
  <svg {...base(p)}><rect x="3" y="5" width="18" height="2.4" rx="1.2" /><rect x="3" y="10.8" width="18" height="2.4" rx="1.2" /><rect x="3" y="16.6" width="11" height="2.4" rx="1.2" /></svg>
);
export const DownloadIcon = (p: P) => (
  <svg {...base(p)}><path d="M12 2a1 1 0 0 0-1 1v10.8L9.2 12a1 1 0 0 0-1.4 1.4l3.4 3.4a1.25 1.25 0 0 0 1.8 0l3.4-3.4a1 1 0 0 0-1.4-1.4L13 13.8V3a1 1 0 0 0-1-1z" /><path d="M5 19a1 1 0 0 0 0 2h14a1 1 0 0 0 0-2z" /></svg>
);
export const PlusIcon = (p: P) => (
  <svg {...base(p)}><path d="M18 10h-4V6a2 2 0 0 0-4 0v4H6a2 2 0 0 0 0 4h4v4a2 2 0 0 0 4 0v-4h4a2 2 0 0 0 0-4z" /></svg>
);
export const DotsVerticalIcon = (p: P) => (
  <svg {...base(p)}><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
);
export const BoltIcon = (p: P) => (
  <svg {...base(p)}><path d="M13.5 2 5 13.5h6L10 22l9-12h-6.2z" /></svg>
);
export const ShuffleIcon = (p: P) => (
  <svg {...base(p)} fill="none"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
const stroke = (p: P) => ({ ...base(p), fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const });
export const HeartOutlineIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M2 9.14C2 14 6.02 16.59 8.96 18.91 10 19.73 11 20.5 12 20.5s2-.77 3.04-1.59C17.98 16.59 22 14 22 9.14S16.5.83 12 5.5C7.5.83 2 4.27 2 9.14" /></svg>
);
export const RepeatIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" /></svg>
);
export const RepeatOneIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3M11 10l1.5-1v6" /></svg>
);
export const QueueIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M3 6h13M3 12h13M3 18h7M17 14l5 3.5-5 3.5z" /></svg>
);
export const SearchIcon = (p: P) => (
  <svg {...stroke(p)}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
);
export const TrashIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
);
export const ArrowUpIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M12 19V5M6 11l6-6 6 6" /></svg>
);
export const ArrowDownIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M12 5v14M6 13l6 6 6-6" /></svg>
);
export const CloseIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const MoonIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" /></svg>
);
export const GaugeIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M4 18a9 9 0 1 1 16 0M12 14l4-5" /></svg>
);
export const CheckIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
);
export const PlusSmallIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M12 5v14M5 12h14" /></svg>
);
export const PhoneIcon = (p: P) => (
  <svg {...stroke(p)}><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M11 18.5h2" /></svg>
);
export const ComputerIcon = (p: P) => (
  <svg {...stroke(p)}><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>
);
export const VolumeIcon = (p: P) => (
  <svg {...stroke(p)}><path d="M11 5 6.5 9H3v6h3.5L11 19V5ZM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></svg>
);
