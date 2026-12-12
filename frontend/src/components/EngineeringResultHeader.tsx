import { ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Badge, ProvenanceBadge, type Tone } from "./ui/Badge";

export interface ClosureStatus {
  status: "pass" | "warn" | "fail" | "na";
  detail: string;
}

export interface EngineeringResultHeaderProps {
  modelName: string;
  modelId: string;
  modelVersion?: string;
  massClosure: ClosureStatus;
  energyClosure: ClosureStatus;
  warningCount: number;
  equations: string[];
  assumptions: string[];
  limitations?: string[];
  provenanceTypes?: Array<
    "user_input" | "engineering_calculation" | "estimated_correlation" | "experimental" | "ml_prediction"
  >;
}

const CLOSURE_TONE: Record<ClosureStatus["status"], Tone> = {
  pass: "ok",
  warn: "warn",
  fail: "error",
  na: "neutral",
};

const CLOSURE_LABEL: Record<ClosureStatus["status"], string> = {
  pass: "Closed",
  warn: "Partial",
  fail: "Check failed",
  na: "Not complete",
};

const DEFAULT_PROVENANCE: NonNullable<EngineeringResultHeaderProps["provenanceTypes"]> = [
  "user_input",
  "engineering_calculation",
  "estimated_correlation",
  "experimental",
  "ml_prediction",
];

/**
 * Common engineering verification banner shown above simulation results.
 * Surfaces scientific model ID, mass/energy balance closure, validation warnings,
 * provenance legend (measured vs. calculated vs. estimated vs. ML), and equations/assumptions.
 */
export function EngineeringResultHeader({
  modelName,
  modelId,
  modelVersion,
  massClosure,
  energyClosure,
  warningCount,
  equations,
  assumptions,
  limitations = [],
  provenanceTypes = DEFAULT_PROVENANCE,
}: EngineeringResultHeaderProps) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className="panel border-accent/30 bg-surface/90 px-4 py-3"
      data-testid="engineering-result-header"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="size-4 text-accent" aria-hidden />
          <span className="text-[12.5px] font-semibold text-text-primary">{modelName}</span>
          <Badge tone="accent">
            {modelId}
            {modelVersion ? ` · v${modelVersion}` : ""}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={CLOSURE_TONE[massClosure.status]} title={massClosure.detail}>
            Mass: {CLOSURE_LABEL[massClosure.status]} ({massClosure.detail})
          </Badge>
          <Badge tone={CLOSURE_TONE[energyClosure.status]} title={energyClosure.detail}>
            Energy: {CLOSURE_LABEL[energyClosure.status]} ({energyClosure.detail})
          </Badge>
          <Badge tone={warningCount === 0 ? "ok" : "warn"}>
            {warningCount === 0 ? "0 warnings" : `${warningCount} warning${warningCount === 1 ? "" : "s"}`}
          </Badge>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="inline-flex h-[22px] items-center gap-1 rounded border border-border-strong bg-inset px-2 text-[11px] text-text-secondary hover:border-accent hover:text-text-primary"
          >
            Equations &amp; assumptions
            {open ? <ChevronUp className="size-3" aria-hidden /> : <ChevronDown className="size-3" aria-hidden />}
          </button>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 text-[11px] text-text-secondary">
        <span>Data provenance key:</span>
        {provenanceTypes.map((p) => (
          <ProvenanceBadge key={p} provenance={p} />
        ))}
        <span className="ml-auto text-[10.5px] text-text-secondary">
          Measured, calculated, correlation-estimated, and ML values are never silently mixed.
        </span>
      </div>

      {open && (
        <div className="mt-3 grid gap-4 border-t border-border/60 pt-3 text-[11.5px] md:grid-cols-2">
          <div>
            <div className="mb-1 font-medium text-text-primary">Governing equations &amp; model basis</div>
            <ul className="space-y-1 font-mono text-[11px] text-accent-2">
              {equations.map((eq) => (
                <li key={eq}>{eq}</li>
              ))}
            </ul>
            {limitations.length > 0 && (
              <>
                <div className="mt-3 mb-1 font-medium text-warn">Known limitations</div>
                <ul className="list-disc space-y-1 pl-4 text-text-secondary">
                  {limitations.map((lim) => (
                    <li key={lim}>{lim}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div>
            <div className="mb-1 font-medium text-text-primary">Model assumptions</div>
            <ul className="list-disc space-y-1 pl-4 text-text-secondary">
              {assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
