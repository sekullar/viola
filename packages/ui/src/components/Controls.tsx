type SwitchProps = { checked: boolean; onChange: (v: boolean) => void; label: string };

export function Switch({ checked, onChange, label }: SwitchProps) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-8 w-14 shrink-0 rounded-full transition-colors duration-200 ${
        checked ? "bg-viola-primary" : "bg-viola-track"
      }`}
    >
      <span
        className="absolute left-1 top-1 h-6 w-6 rounded-full bg-viola-text"
        style={{
          transform: checked ? "translateX(24px)" : "translateX(0)",
          transition: "transform var(--dur-press, 600ms) var(--ease-spring)",
        }}
      />
    </button>
  );
}

type SliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  hint?: string;
  onChange: (v: number) => void;
};

export function Slider({ label, value, min, max, step, unit = "", hint, onChange }: SliderProps) {
  return (
    <label className="block">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-sm font-medium text-viola-text">{label}</span>
        <span className="font-mono text-sm text-viola-primary">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="viola-range w-full"
      />
      {hint && <p className="mt-1 text-xs text-viola-dim">{hint}</p>}
    </label>
  );
}
