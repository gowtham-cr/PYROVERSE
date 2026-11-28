import type { ReactNode } from "react";

export type Tone = "accent" | "cyan" | "warn" | "error" | "neutral";

const TONES: Record<Tone, string> = {
  accent: "border-accent/50 text-accent bg-accent/10",
  cyan: "border-accent-2/50 text-accent-2 bg-accent-2/10",
  warn: "border-warn/50 text-warn bg-warn/10",
  error: "border-error/50 text-error bg-error/10",
  neutral: "border-border-strong/60 text-text-secondary bg-raised/60",
};

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={`num inline-flex h-[18px] items-center gap-1 rounded-xs border px-1.5 text-[10px] font-medium tracking-[0.08em] uppercase ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function Dot({ tone }: { tone: Tone | "loading" }) {
  const cls =
    tone === "loading"
      ? "bg-text-secondary animate-pulse"
      : tone === "accent"
        ? "bg-accent shadow-[0_0_6px_var(--color-accent)]"
        : tone === "error"
          ? "bg-error"
          : tone === "warn"
            ? "bg-warn"
            : tone === "cyan"
              ? "bg-accent-2"
              : "bg-text-secondary";
  return <span aria-hidden className={`inline-block size-1.5 rounded-full ${cls}`} />;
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
