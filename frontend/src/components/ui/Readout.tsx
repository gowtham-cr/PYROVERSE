import type { ReactNode } from "react";

/** A large numeric readout with label and unit. */
export function Readout({
  label,
  value,
  unit,
  sub,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  sub?: ReactNode;
  tone?: "default" | "accent" | "cyan";
}) {
  const color =
    tone === "accent"
      ? "text-accent [text-shadow:0_0_18px_color-mix(in_srgb,var(--color-accent)_55%,transparent)]"
      : tone === "cyan"
        ? "text-accent-2 [text-shadow:0_0_18px_color-mix(in_srgb,var(--color-accent-2)_45%,transparent)]"
        : "text-text-primary";
  return (
    <div className="relative flex min-w-0 flex-col gap-1 pl-3">
      <span aria-hidden className="absolute inset-y-0 left-0 w-px bg-linear-to-b from-accent/70 via-accent-2/30 to-transparent" />
      <span className="label truncate">{label}</span>
      <span className={`num text-[22px] leading-none font-medium ${color}`}>
        {value}
        {unit && <span className="ml-1 text-[12px] text-text-secondary">{unit}</span>}
      </span>
      {sub && <span className="text-[11px] text-text-secondary">{sub}</span>}
    </div>
  );
}

export function fmt(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return v.toFixed(digits);
}
