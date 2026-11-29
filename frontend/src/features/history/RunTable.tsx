import { Link } from "react-router";
import type { RunSummary } from "../../api/client";
import { Badge } from "../../components/ui/Badge";

export const KIND_LABEL: Record<string, string> = {
  biomass_characterization: "Biomass characterization",
  pyrolysis: "Pyrolysis",
  gasification: "Gasification (equilibrium)",
  flowsheet: "Process flowsheet",
};

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function RunTable({
  runs,
  compact,
  selected,
  onToggle,
}: {
  runs: RunSummary[];
  compact?: boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="label border-b border-border text-left">
            {onToggle && <th className="w-8 px-4 py-2 font-normal" aria-label="Select" />}
            <th className="px-4 py-2 font-normal">Run</th>
            <th className="px-4 py-2 font-normal">Name</th>
            <th className="px-4 py-2 font-normal">Type</th>
            {!compact && <th className="px-4 py-2 font-normal">Model</th>}
            {!compact && <th className="px-4 py-2 font-normal">Code</th>}
            <th className="px-4 py-2 font-normal">Recorded</th>
            <th className="px-4 py-2 font-normal">Status</th>
            <th className="px-4 py-2 text-right font-normal">Actions</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} className="border-b border-border last:border-0 hover:bg-raised/40">
              {onToggle && (
                <td className="px-4 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Select ${r.name}`}
                    checked={selected?.has(r.id) ?? false}
                    onChange={() => onToggle(r.id)}
                    className="accent-[var(--color-accent)]"
                  />
                </td>
              )}
              <td className="num px-4 py-2 text-accent-2">{shortId(r.id)}</td>
              <td className="max-w-[220px] truncate px-4 py-2">{r.name}</td>
              <td className="px-4 py-2 text-text-secondary">{KIND_LABEL[r.kind] ?? r.kind}</td>
              {!compact && (
                <td className="num px-4 py-2 text-[11px] text-text-secondary">
                  {r.model_id} {r.model_version}
                </td>
              )}
              {!compact && <td className="num px-4 py-2 text-[11px] text-text-secondary">{r.code_version}</td>}
              <td className="num px-4 py-2 text-[11px] whitespace-nowrap text-text-secondary">{formatTime(r.created_at)}</td>
              <td className="px-4 py-2">
                <Badge tone={r.status === "completed" ? "accent" : "warn"}>{r.status}</Badge>
              </td>
              <td className="px-4 py-2 text-right whitespace-nowrap">
                <Link to={`/reports?run=${r.id}`} className="label hover:!text-accent-2">
                  Report
                </Link>
                {r.kind === "biomass_characterization" && (
                  <Link to={`/biomass?run=${r.id}`} className="label ml-3 hover:!text-accent-2">
                    Load
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
