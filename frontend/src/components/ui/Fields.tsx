import { type ReactNode, useId } from "react";

import { rovingKeyDown } from "./roving";

/** States: default, hover (enabled only), focus (cyan border + global ring), disabled, error (rose border + message). */
const INPUT =
  "num h-8 w-full rounded-md border bg-inset/80 px-2.5 text-[13px] text-text-primary shadow-[inset_0_1px_2px_rgb(0_0_0/0.45)] outline-none transition-[border-color,box-shadow] duration-(--duration-fast) placeholder:text-text-secondary/70 enabled:hover:border-border-strong focus:border-accent-2 focus:shadow-glow-soft disabled:cursor-not-allowed";

function FieldShell({
  id,
  label,
  unit,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  unit?: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="label flex items-baseline justify-between gap-2">
        <span className="truncate">{label}</span>
        {unit && <span className="num normal-case tracking-normal text-text-secondary/80">{unit}</span>}
      </label>
      {children}
      {error ? (
        <p id={`${id}-err`} role="alert" className="text-[11px] leading-snug text-error">
          {error}
        </p>
      ) : hint ? (
        <p className="text-[11px] leading-snug text-text-secondary">{hint}</p>
      ) : null}
    </div>
  );
}

interface NumberFieldProps {
  label: string;
  unit?: string;
  /** Raw text so users can type freely; empty string means "not reported". */
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  hint?: ReactNode;
  placeholder?: string;
  step?: number;
  disabled?: boolean;
}

export function NumberField({ label, unit, value, onChange, error, hint, placeholder, step = 0.01, disabled }: NumberFieldProps) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} unit={unit} hint={hint} error={error}>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step={step}
        value={value}
        placeholder={placeholder ?? "not reported"}
        disabled={disabled}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-err` : undefined}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT} ${error ? "border-error" : "border-border-strong/50"} disabled:opacity-50`}
      />
    </FieldShell>
  );
}

export function TextField({
  label,
  value,
  onChange,
  error,
  hint,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string | null;
  hint?: ReactNode;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <input
        id={id}
        value={value}
        placeholder={placeholder}
        aria-invalid={!!error}
        onChange={(e) => onChange(e.target.value)}
        className={`${INPUT} font-sans ${error ? "border-error" : "border-border-strong/50"}`}
      />
    </FieldShell>
  );
}

export interface Option<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  hint,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: Option<T>[];
  hint?: ReactNode;
}) {
  const id = useId();
  return (
    <FieldShell id={id} label={label} hint={hint}>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className={`${INPUT} cursor-pointer border-border-strong/50 font-sans`}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled} className="bg-panel">
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

/** Slider + numeric entry for an operating parameter. */
export function RangeField({
  label,
  unit,
  value,
  onChange,
  min,
  max,
  step,
  error,
  hint,
}: {
  label: string;
  unit: string;
  value: string;
  onChange: (v: string) => void;
  min: number;
  max: number;
  step: number;
  error?: string | null;
  hint?: ReactNode;
}) {
  const id = useId();
  const num = Number(value);
  const sliderVal = value === "" || Number.isNaN(num) ? min : Math.min(max, Math.max(min, num));
  return (
    <FieldShell id={id} label={label} unit={unit} hint={hint} error={error}>
      <div className="flex items-center gap-3">
        <input
          type="range"
          aria-label={`${label} slider`}
          min={min}
          max={max}
          step={step}
          value={sliderVal}
          onChange={(e) => onChange(e.target.value)}
          className="h-1 flex-1 cursor-pointer accent-[var(--color-accent)]"
        />
        <input
          id={id}
          type="number"
          step={step}
          value={value}
          aria-invalid={!!error}
          onChange={(e) => onChange(e.target.value)}
          className={`${INPUT} w-24 text-right ${error ? "border-error" : "border-border-strong/50"}`}
        />
      </div>
    </FieldShell>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: Option<T>[];
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className="label">
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={id} className="flex rounded-md border border-border-strong/50 bg-inset/80 p-0.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            tabIndex={value === o.value ? 0 : -1}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => rovingKeyDown(e, options, value, onChange, "radio")}
            className={`h-7 flex-1 rounded-xs px-2 text-[12px] font-medium transition-colors duration-(--duration-fast) enabled:active:bg-inset disabled:cursor-not-allowed disabled:opacity-40 ${
              value === o.value
                ? "bg-accent/15 text-accent-strong shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_45%,transparent),0_0_12px_-4px_var(--color-accent)]"
                : "text-text-secondary enabled:hover:text-text-primary"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
