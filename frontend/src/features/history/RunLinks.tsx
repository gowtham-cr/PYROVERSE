import { Link } from "react-router";
import { AUDITABLE_KINDS } from "../calc/calcModel";

/**
 * Where a saved run can be opened: its report; for pyrolysis, gasification and flowsheet runs the Digital Twin
 * and the balance audit (both re-solve the run from its stored inputs and only read it); for biomass runs, the
 * inputs reloaded into the workspace.
 */
export function RunLinks({ id, kind, arrow, className = "" }: { id: string; kind: string; arrow?: boolean; className?: string }) {
  const q = `?run=${encodeURIComponent(id)}`;
  const links: { to: string; label: string; title: string }[] = [{ to: `/reports${q}`, label: arrow ? "Open report" : "Report", title: "Traceable report of this run" }];
  if ((AUDITABLE_KINDS as readonly string[]).includes(kind)) {
    links.push({ to: `/twin${q}`, label: "Twin", title: "Show this run in the Digital Twin" });
    links.push({ to: `/calculations${q}`, label: "Audit", title: "Audit this run's mass, element and energy balances" });
  }
  if (kind === "biomass_characterization") links.push({ to: `/biomass${q}`, label: "Load", title: "Load this run's inputs into the biomass workspace" });
  return (
    <span className={`inline-flex items-center gap-3 whitespace-nowrap ${className}`}>
      {links.map((l) => (
        <Link key={l.to} to={l.to} title={l.title} className="label hover:!text-accent-2">
          {l.label}
          {arrow ? " →" : ""}
        </Link>
      ))}
    </span>
  );
}
