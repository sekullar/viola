import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement>;

const stroke = (p: P) => ({
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  ...p,
});

export const FolderMusicIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.2H19a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    <path d="M11 15.5a1.5 1.5 0 1 1-1.5-1.5 1.5 1.5 0 0 1 1.5 1.5Zm0 0V11l4-.8V14" />
    <circle cx="13.8" cy="14.5" r="1.2" />
  </svg>
);

export const FolderPlusIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.2H19a2 2 0 0 1 2 2v8.8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    <path d="M12 11v5M9.5 13.5h5" />
  </svg>
);

export const SettingsIcon = (p: P) => (
  <svg {...stroke(p)}>
    <circle cx="12" cy="12" r="3.2" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .32 1.76l.06.06a1.9 1.9 0 1 1-2.69 2.69l-.06-.06a1.6 1.6 0 0 0-1.76-.32 1.6 1.6 0 0 0-.97 1.46V21a1.9 1.9 0 1 1-3.8 0v-.09a1.6 1.6 0 0 0-1.05-1.46 1.6 1.6 0 0 0-1.76.32l-.06.06a1.9 1.9 0 1 1-2.69-2.69l.06-.06a1.6 1.6 0 0 0 .32-1.76 1.6 1.6 0 0 0-1.46-.97H3a1.9 1.9 0 1 1 0-3.8h.09a1.6 1.6 0 0 0 1.46-1.05 1.6 1.6 0 0 0-.32-1.76l-.06-.06a1.9 1.9 0 1 1 2.69-2.69l.06.06a1.6 1.6 0 0 0 1.76.32h.08a1.6 1.6 0 0 0 .97-1.46V3a1.9 1.9 0 1 1 3.8 0v.09a1.6 1.6 0 0 0 .97 1.46 1.6 1.6 0 0 0 1.76-.32l.06-.06a1.9 1.9 0 1 1 2.69 2.69l-.06.06a1.6 1.6 0 0 0-.32 1.76v.08a1.6 1.6 0 0 0 1.46.97H21a1.9 1.9 0 1 1 0 3.8h-.09a1.6 1.6 0 0 0-1.51 1.13Z" />
  </svg>
);

export const LyricsIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M4 6h10M4 11h16M4 16h12M4 20h7" />
    <circle cx="18.5" cy="18" r="2" />
    <path d="M20.5 18V12.5" />
  </svg>
);

export const WaveformIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />
  </svg>
);

export const VolumeHighIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M11 5 6.5 9H3v6h3.5L11 19V5Z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
  </svg>
);

export const VolumeLowIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M11 5 6.5 9H3v6h3.5L11 19V5Z" />
    <path d="M15.5 8.8a4.5 4.5 0 0 1 0 6.4" />
  </svg>
);

export const VolumeMuteIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M11 5 6.5 9H3v6h3.5L11 19V5Z" />
    <path d="m16 9 5 6M21 9l-5 6" />
  </svg>
);

export const ExpandIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" />
  </svg>
);

export const PanelRightIcon = (p: P) => (
  <svg {...stroke(p)}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M15 4v16" />
  </svg>
);

export const ChevronLeftIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="m15 6-6 6 6 6" />
  </svg>
);

export const ChevronRightIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="m9 6 6 6-6 6" />
  </svg>
);

export const RefreshIcon = (p: P) => (
  <svg {...stroke(p)}>
    <path d="M20 11a8 8 0 1 0 2 5.3" />
    <path d="M20 4v7h-7" />
  </svg>
);

export const ViolaMark = (p: P) => (
  <svg width={26} height={26} viewBox="0 0 28 28" fill="none" {...p}>
    <rect width="28" height="28" rx="7" fill="#9E00B3" />
    <path
      d="M8.4 9.5 14 19.6l5.6-10.1"
      stroke="#F2F2F0"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="14" cy="9.2" r="1.6" fill="#F2F2F0" />
  </svg>
);
