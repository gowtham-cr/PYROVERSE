import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { api } from "../../api/client";
import { MODULES } from "../../app/modules";
import { Detail } from "../../components/Detail";
import { ReactorSchematic } from "../../components/ReactorSchematic";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge, Dot } from "../../components/ui/Badge";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { Readout } from "../../components/ui/Readout";
import { RunTable } from "../history/RunTable";

const COMPONENT_LABELS: Record<string, string> = { database: "Database (PostgreSQL)", queue: "Job queue (Redis)" };

function Hero() {
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 15_000, retry: false });
  const overview = useQuery({ queryKey: ["overview"], queryFn: api.overview, retry: false });
  const live = MODULES.filter((m) => m.status === "live").length;

  return (
    <section className="panel relative overflow-hidden">
      <div className="grid gap-6 p-6 lg:grid-cols-[1.15fr_1fr]">
        <div className="flex flex-col justify-between gap-6">
          <div>
            <div className="label mb-3 flex items-center gap-2">
              <span className="text-accent">SYS-00</span> Engineering overview
            </div>
            <h1 className="text-[28px] leading-tight font-semibold tracking-tight">
              Biomass pyrolysis &amp; gasification
              <br />
              <span className="text-text-secondary">simulation platform</span>
            </h1>
            <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-text-secondary">
              Traceable engineering calculations for agricultural residues. Every value carries its unit, basis and
              provenance; machine-learning predictions are never mixed with engineering results.
            </p>
            <Detail tag="explanation">
              <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-text-secondary">
                In a downdraft gasifier, biomass moves down through four zones: it dries, releases volatiles
                (pyrolysis), partly burns with the air supplied at the throat (oxidation), and the hot char then reduces
                CO₂ and H₂O to the combustible gases CO and H₂ (reduction).
              </p>
            </Detail>
          </div>

          <div className="grid grid-cols-3 gap-4">
            <Readout
              label="Recorded runs"
              value={overview.isSuccess ? overview.data.total_runs : overview.isError ? "—" : "…"}
              sub={overview.isError ? "database unavailable" : "all modules"}
              tone="accent"
            />
            <Readout label="Live modules" value={`${live}/${MODULES.length}`} sub="see readiness below" />
            <Readout
              label="Services"
              value={
                health.isPending ? "…" : health.isError ? "offline" : health.data.status === "ok" ? "nominal" : "degraded"
              }
              tone={health.isSuccess && health.data.status === "ok" ? "cyan" : "default"}
              sub={health.isSuccess ? `code ${health.data.code_version}` : "backend"}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Link
              to="/biomass"
              className="inline-flex h-8 items-center gap-2 rounded-sm border border-accent bg-accent px-3.5 text-[12px] font-medium text-text-on-accent hover:bg-accent-strong active:translate-y-px"
            >
              New biomass characterization <ArrowRight className="size-3.5" />
            </Link>
            <Link
              to="/history"
              className="inline-flex h-8 items-center gap-2 rounded-md border border-border-strong/70 bg-raised/80 px-3.5 text-[12px] font-medium shadow-[inset_0_1px_0_rgb(186_220_255/0.06)] transition-[color,border-color,box-shadow] duration-(--duration-fast) hover:border-accent-2 hover:text-accent-2 hover:shadow-glow-soft active:translate-y-px"
            >
              Run history
            </Link>
          </div>
        </div>
        <div className="relative hidden items-center justify-center lg:flex">
          <div className="absolute inset-6 rounded-full bg-[radial-gradient(closest-side,rgb(245_158_11/0.08),transparent)]" aria-hidden />
          <ReactorSchematic className="relative h-[330px] w-full max-w-[460px]" />
          <span className="absolute right-0 bottom-0">
            <Badge>Conceptual schematic</Badge>
          </span>
        </div>
      </div>
      <div className="scanline" aria-hidden />
    </section>
  );
}

function Services() {
  const q = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 15_000, retry: false });
  if (q.isPending) return <p className="text-[13px] text-text-secondary">Checking services…</p>;
  if (q.isError)
    return (
      <p role="alert" className="flex items-center gap-2 text-[13px] text-error">
        <Dot tone="error" /> API unreachable. Start the backend with <code className="num">docker compose up -d</code>.
      </p>
    );
  return (
    <table className="w-full text-[13px]">
      <tbody>
        <tr className="border-b border-border">
          <td className="py-2 text-text-secondary">API</td>
          <td className="py-2 text-right">
            <span className="inline-flex items-center gap-2">
              <Dot tone={q.data.status === "ok" ? "ok" : "warn"} />
              {q.data.status === "ok" ? "Available" : "Degraded"}
            </span>
          </td>
        </tr>
        {Object.entries(q.data.components).map(([k, c]) => (
          <tr key={k} className="border-b border-border last:border-0">
            <td className="py-2 text-text-secondary">{COMPONENT_LABELS[k] ?? k}</td>
            <td className="py-2 text-right">
              <span className="inline-flex items-center gap-2">
                <Dot tone={c.status === "ok" ? "ok" : "error"} />
                {c.status === "ok" ? "Available" : `Unavailable${c.detail ? ` (${c.detail})` : ""}`}
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ModelRegistry() {
  return (
    <table className="w-full text-[12px]">
      <thead>
        <tr className="label border-b border-border text-left">
          <th className="py-2 font-normal">Model</th>
          <th className="py-2 font-normal">Type</th>
          <th className="py-2 font-normal">Status</th>
        </tr>
      </thead>
      <tbody>
        <tr className="border-b border-border">
          <td className="num py-2">biomass.characterization.definitional 1.0.0</td>
          <td className="py-2 text-text-secondary">Definitional (ASTM D3180)</td>
          <td className="py-2">
            <Badge tone="accent" title="Verified by automated tests; no empirical parameters to validate">Verified</Badge>
          </td>
        </tr>
        <tr className="border-b border-border">
          <td className="num py-2 text-text-secondary">gasification.equilibrium</td>
          <td className="py-2 text-text-secondary">Gibbs minimization (Cantera 3.2)</td>
          <td className="py-2">
            <Badge tone="warn" title="Engine passed the NIST-JANAF spike; model specification not approved">Engine checked · M4</Badge>
          </td>
        </tr>
        <tr>
          <td className="num py-2 text-text-secondary">ML models</td>
          <td className="py-2 text-text-secondary">—</td>
          <td className="py-2">
            <Badge>None registered</Badge>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function DashboardPage() {
  const runs = useQuery({ queryKey: ["runs"], queryFn: () => api.runs(), retry: false });
  return (
    <div className="flex flex-col gap-5">
      <Hero />
      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        <Panel
          code="SYS-01"
          title="Recent runs"
          actions={
            <Link to="/history" className="label hover:!text-accent-2">
              All runs →
            </Link>
          }
          bodyClassName="p-0"
        >
          {runs.isError ? (
            <div className="p-4">
              <EmptyState title="Runs unavailable">The database could not be reached.</EmptyState>
            </div>
          ) : runs.data && runs.data.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No runs recorded">
                Save a biomass characterization to create the first traceable run.
              </EmptyState>
            </div>
          ) : (
            <RunTable runs={(runs.data ?? []).slice(0, 6)} compact />
          )}
        </Panel>
        <div className="flex flex-col gap-5">
          <Panel code="SYS-02" title="Services">
            <Services />
          </Panel>
          <Panel code="SYS-03" title="Model registry">
            <ModelRegistry />
          </Panel>
        </div>
      </div>
      <Panel code="SYS-04" title="Module readiness" bodyClassName="p-0">
        <table className="w-full text-[12.5px]">
          <thead>
            <tr className="label border-b border-border text-left">
              <th className="px-4 py-2 font-normal">Module</th>
              <th className="px-4 py-2 font-normal">Status</th>
              <th className="px-4 py-2 font-normal">Available now</th>
            </tr>
          </thead>
          <tbody>
            {MODULES.filter((m) => m.path !== "/").map((m) => (
              <tr key={m.path} className="border-b border-border last:border-0 hover:bg-raised/40">
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <Link to={m.path} className="flex items-center gap-2 hover:text-accent-2">
                    <span className="num text-[10.5px] text-accent">{m.code}</span>
                    {m.label}
                  </Link>
                </td>
                <td className="px-4 py-2.5 whitespace-nowrap">
                  <ModuleStatusBadge status={m.status} milestone={m.milestone} />
                </td>
                <td className="px-4 py-2.5 text-text-secondary">{m.available}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  );
}
