import type { CharacterizationOut, QuantityOut } from "../../api/client";
import { ProvenanceBadge } from "../../components/ui/Badge";
import { fmt } from "../../components/ui/Readout";
import { BASIS_LABEL, COMPONENT_LABEL } from "./model";

const PROX_ROWS = ["moisture", "volatile_matter", "fixed_carbon", "ash"];
const ULT_ROWS = ["carbon", "hydrogen", "nitrogen", "sulfur", "oxygen", "ash"];

function Cell({ q }: { q?: QuantityOut }) {
  if (!q) return <td className="num px-3 py-2 text-right text-text-secondary/60">—</td>;
  const byDiff = (q.assumptions ?? []).includes("by difference");
  return (
    <td className="px-3 py-2 text-right">
      <span className="inline-flex items-center justify-end gap-2">
        <span className="num">{fmt(q.value, 2)}</span>
        <ProvenanceBadge provenance={q.provenance} byDifference={byDiff} />
      </span>
    </td>
  );
}

function CompositionTable({
  title,
  rows,
  section,
  bases,
}: {
  title: string;
  rows: string[];
  section: Record<string, Record<string, QuantityOut>>;
  bases: string[];
}) {
  const present = bases.filter((b) => section[b]);
  const shownRows = rows.filter((r) => present.some((b) => section[b]?.[r]));
  return (
    <table className="w-full text-[12.5px]">
      <caption className="label pb-2 text-left">{title}</caption>
      <thead>
        <tr className="label border-b border-border">
          <th className="px-3 py-2 text-left font-normal">Component</th>
          {present.map((b) => (
            <th key={b} className="px-3 py-2 text-right font-normal">
              {BASIS_LABEL[b]} <span className="text-text-secondary/60">({b})</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shownRows.map((r) => (
          <tr key={r} className="border-b border-border last:border-0">
            <td className="px-3 py-2 text-text-secondary">
              {r === "ash" ? "Ash" : COMPONENT_LABEL[r]} <span className="num text-[10.5px] text-text-secondary/60">wt%</span>
            </td>
            {present.map((b) => (
              <Cell key={b} q={section[b]?.[r]} />
            ))}
          </tr>
        ))}
        <tr className="label">
          <td className="px-3 py-2">Σ</td>
          {present.map((b) => (
            <td key={b} className="num px-3 py-2 text-right">
              {fmt(
                Object.values(section[b] ?? {}).reduce((s, q) => s + q.value, 0),
                2,
              )}
            </td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

export function ProximateTable({ r }: { r: CharacterizationOut }) {
  return <CompositionTable title="Proximate analysis" rows={PROX_ROWS} section={r.proximate} bases={["ar", "db", "daf"]} />;
}

export function UltimateTable({ r }: { r: CharacterizationOut }) {
  if (Object.keys(r.ultimate).length === 0) return null;
  return <CompositionTable title="Ultimate analysis" rows={ULT_ROWS} section={r.ultimate} bases={["db", "daf"]} />;
}
