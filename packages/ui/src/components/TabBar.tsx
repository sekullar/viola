import type { ComponentType, SVGProps } from "react";

export type Tab = { path: string; label: string; icon: ComponentType<SVGProps<SVGSVGElement>> };
type Props = { tabs: Tab[]; active: string; onSelect: (path: string) => void };

export function TabBar({ tabs, active, onSelect }: Props) {
  return (
    <nav className="flex w-full items-center justify-between px-6 pb-[calc(var(--viola-safe-bottom)+0.5rem)] pt-2">
      {tabs.map(({ path, label, icon: Icon }) => {
        const on = active === path;
        return (
          <button key={path} onClick={() => onSelect(path)} className="viola-press flex flex-col items-center gap-1">
            <Icon width={28} height={28} className={on ? "text-viola-primary" : "text-viola-dim"} />
            <span className={`text-xs font-medium ${on ? "text-viola-primary" : "text-viola-dim"}`}>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
