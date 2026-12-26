import type { ComponentType, SVGProps } from "react";

export type DeviceOption<T extends string = string> = {
  id: T;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  disabled?: boolean;
};

type SwitchProps<T extends string> = { options: DeviceOption<T>[]; value: T; onChange: (id: T) => void; compact?: boolean; className?: string };

/** Çıkış cihazı seçici: mor vurgu seçilen cihaza yaylanarak kayar (yalnız transform). */
export function DeviceSwitch<T extends string>({ options, value, onChange, compact = false, className = "" }: SwitchProps<T>) {
  const index = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div role="radiogroup" aria-label="Çıkış cihazı" className={`relative flex rounded-full bg-white/[0.08] p-[3px] ${className}`}>
      <span
        aria-hidden
        className="viola-device-pill absolute inset-y-[3px] left-[3px] rounded-full bg-viola-primary"
        style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map(({ id, label, icon: Icon, disabled }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={id === value}
          disabled={disabled}
          title={label}
          onClick={() => id !== value && onChange(id)}
          className={`relative flex min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold transition-colors duration-200 disabled:opacity-35 ${
            compact ? "h-6 px-1.5 text-[11px]" : "h-8 px-3 text-[12.5px]"
          } ${id === value ? "text-white" : "text-white/55"}`}
        >
          <Icon width={compact ? 13 : 15} height={compact ? 13 : 15} className="shrink-0" />
          <span className="truncate">{label}</span>
        </button>
      ))}
    </div>
  );
}

/** Mini oynatıcıdaki cihaz rozeti: etiketler alt alta durur, etkin olan kayarak görünür. */
export function DeviceBadge<T extends string>({ options, value }: { options: DeviceOption<T>[]; value: T }) {
  const index = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <span className="block h-[15px] overflow-hidden">
      <span className="viola-device-pill block" style={{ transform: `translateY(${-index * 15}px)` }}>
        {options.map(({ id, label, icon: Icon }, i) => (
          <span
            key={id}
            aria-hidden={id !== value}
            className={`flex h-[15px] items-center gap-1 text-[10.5px] font-medium leading-none ${i === 0 ? "text-[#96949f]" : "text-[#cf7bdc]"}`}
          >
            <Icon width={11} height={11} className="shrink-0" />
            <span className="truncate">{label}</span>
          </span>
        ))}
      </span>
    </span>
  );
}
