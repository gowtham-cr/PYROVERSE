import { useId } from "react";

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
}: {
  tabs: { value: T; label: string; badge?: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  const id = useId();
  return (
    <div role="tablist" aria-label={label} className="flex border-b border-border">
      {tabs.map((t) => (
        <button
          key={t.value}
          id={`${id}-${t.value}`}
          role="tab"
          type="button"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={`num relative h-9 px-4 text-[11px] tracking-[0.1em] uppercase transition-colors duration-(--duration-fast) ${
            value === t.value ? "text-text-primary" : "text-text-secondary hover:text-text-primary"
          }`}
        >
          {t.label}
          {t.badge && <span className="ml-1.5 text-accent-2">{t.badge}</span>}
          {value === t.value && <span className="absolute inset-x-2 -bottom-px h-px bg-accent" />}
        </button>
      ))}
    </div>
  );
}
