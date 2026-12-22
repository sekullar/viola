type Props = { title: string; cover?: string; fallback?: import("react").ReactNode; onClick?: () => void };

export function PlaylistCard({ title, cover, fallback, onClick }: Props) {
  return (
    <button
      onClick={onClick}
      className="viola-press flex w-40 shrink-0 flex-col overflow-hidden rounded-viola-card border border-viola-border bg-viola-surface text-left"
    >
      <div className="flex h-40 w-full items-center justify-center bg-viola-surface-2">
        {cover ? <img src={cover} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : fallback}
      </div>
      <p className="truncate px-3 py-2.5 text-sm font-semibold text-viola-text">{title}</p>
    </button>
  );
}
