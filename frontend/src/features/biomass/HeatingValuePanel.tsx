import type { HeatingValueOut, QuantityOut } from "../../api/client";
import { Badge, ProvenanceBadge } from "../../components/ui/Badge";
import { EmptyState } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import { BASIS_LABEL } from "./model";

const ROWS: { key: "hhv_constant_volume" | "hhv_constant_pressure" | "lhv_constant_pressure"; label: string; sub: string }[] = [
  { key: "hhv_constant_volume", label: "HHV (gross)", sub: "constant volume" },
  { key: "hhv_constant_pressure", label: "HHV (gross)", sub: "constant pressure" },
  { key: "lhv_constant_pressure", label: "LHV (net)", sub: "constant pressure" },
];
const BASES = ["ar", "db", "daf"];

function Cell({ q }: { q?: QuantityOut }) {
  if (!q) return <td className="num px-3 py-2 text-right text-text-secondary/60">—</td>;
  return (
    <td className="px-3 py-2 text-right">
      <span className="inline-flex items-center justify-end gap-2">
        <span className="num">{fmt(q.value, 3)}</span>
        <ProvenanceBadge provenance={q.provenance} />
      </span>
    </td>
  );
}

/** Heating values by basis. Estimates are labelled as such everywhere; a measured value is never implied. */
export function HeatingValuePanel({ hv }: { hv?: HeatingValueOut | null }) {
  if (!hv) {
    return <EmptyState title="No heating value">This run was recorded before heating values were calculated.</EmptyState>;
  }
  if (!hv.method) {
    return (
      <EmptyState title="No heating value">
        {hv.notes.join(" ")} A measured HHV is preferred; the correlation estimate is optional (Properties tab).
      </EmptyState>
    );
  }
  const estimate = hv.method === "channiwala_parikh_2002";
  const present = BASES.filter((b) => ROWS.some((r) => hv[r.key][b]));
  const rows = ROWS.filter((r) => Object.keys(hv[r.key]).length > 0);
  return (
    <div className="flex flex-col gap-3" data-testid="heating-value">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        {estimate ? <Badge tone="warn">Estimate · Channiwala &amp; Parikh (2002)</Badge> : <Badge tone="accent">Measured HHV</Badge>}
        <span className="text-text-secondary">MJ/kg of fuel on each basis, 25 °C</span>
      </div>
      {hv.published_error && estimate && <p className="text-[12px] leading-snug text-warn">{hv.published_error}</p>}
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="label border-b border-border">
            <th className="px-3 py-2 text-left font-normal">Heating value</th>
            {present.map((b) => (
              <th key={b} className="px-3 py-2 text-right font-normal">
                {BASIS_LABEL[b]} <span className="text-text-secondary/60">({b})</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-border last:border-0">
              <td className="px-3 py-2 text-text-secondary">
                {r.label} <span className="text-[10.5px] text-text-secondary/60">{r.sub}</span>
              </td>
              {present.map((b) => (
                <Cell key={b} q={hv[r.key][b]} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {hv.estimate_comparison && (
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-text-secondary">
          Correlation estimate for comparison:
          <span className="num text-text-primary">{fmt(hv.estimate_comparison.value, 3)} MJ/kg db</span>
          <ProvenanceBadge provenance={hv.estimate_comparison.provenance} />
          <span>not used downstream.</span>
        </p>
      )}
      {(hv.warnings.length > 0 || hv.notes.length > 0) && (
        <ul className="flex flex-col gap-1.5 text-[12px]">
          {hv.warnings.map((w) => (
            <li key={w} className="flex gap-2 text-warn">
              <span aria-hidden>▲</span>
              {w}
            </li>
          ))}
          {hv.notes.map((n) => (
            <li key={n} className="text-text-secondary">
              {n}
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] leading-snug text-text-secondary">
        Models: {Object.entries(hv.models).map(([k, v]) => `${k} ${v}`).join(" · ")}. {hv.assumptions.join(" ")}
      </p>
    </div>
  );
}
