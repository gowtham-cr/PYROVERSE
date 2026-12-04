import type { ReactNode } from "react";

/** accent: brand and interactive (blue); ok: passed checks and healthy services; cyan: ML and secondary data. */
export type Tone = "accent" | "ok" | "cyan" | "warn" | "error" | "neutral";

const TONES: Record<Tone, string> = {
  accent: "border-accent/55 text-accent bg-accent/12 shadow-[0_0_10px_-4px_var(--color-accent)]",
  ok: "border-ok/50 text-ok bg-ok/10",
  cyan: "border-accent-2/50 text-accent-2 bg-accent-2/10",
  warn: "border-warn/50 text-warn bg-warn/10",
  error: "border-error/50 text-error bg-error/10",
  neutral: "border-border-strong/60 text-text-secondary bg-raised/60",
};

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={`num inline-flex h-[18px] items-center gap-1 rounded-sm border px-1.5 text-[10.5px] font-medium whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

const DOT: Record<Tone | "loading", string> = {
  loading: "bg-text-secondary animate-pulse",
  accent: "bg-accent shadow-[0_0_6px_var(--color-accent)]",
  ok: "bg-ok shadow-[0_0_6px_var(--color-ok)]",
  error: "bg-error shadow-[0_0_6px_var(--color-error)]",
  warn: "bg-warn",
  cyan: "bg-accent-2 shadow-[0_0_6px_var(--color-accent-2)]",
  neutral: "bg-text-secondary",
};

export function Dot({ tone }: { tone: Tone | "loading" }) {
  return <span aria-hidden className={`inline-block size-1.5 rounded-full ${DOT[tone]}`} />;
}

const PROVENANCE: Record<string, { label: string; tone: Tone; title: string }> = {
  user_input: { label: "Input", tone: "neutral", title: "Value entered by the user" },
  engineering_calculation: { label: "Calc", tone: "accent", title: "Engineering calculation" },
  ml_prediction: { label: "ML", tone: "cyan", title: "Machine-learning prediction" },
  hybrid: { label: "Hybrid", tone: "cyan", title: "Physics model corrected by ML" },
  experimental: { label: "Exp", tone: "warn", title: "Measured value from a cited source" },
  estimated_correlation: { label: "Corr", tone: "warn", title: "Estimated with a published correlation" },
};

export function ProvenanceBadge({ provenance, byDifference }: { provenance: string; byDifference?: boolean }) {
  const p = PROVENANCE[provenance] ?? { label: provenance, tone: "neutral" as Tone, title: provenance };
  return (
    <Badge tone={p.tone} title={byDifference ? `${p.title}, by difference` : p.title}>
      {p.label}
      {byDifference && <span className="opacity-80">·Δ</span>}
    </Badge>
  );
}
