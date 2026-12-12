import { useQuery } from "@tanstack/react-query";
import { Download, Printer } from "lucide-react";
import { useSearchParams } from "react-router";
import { api, type FlowsheetOut, type GasificationOut, type PyrolysisOut, type RunOut } from "../../api/client";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { EmptyState, PageHeader, Panel } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import { asCharacterization } from "../biomass/model";
import { HeatingValuePanel } from "../biomass/HeatingValuePanel";
import { ProximateTable, UltimateTable } from "../biomass/ResultTables";
import { formatTime, KIND_LABEL, shortId } from "../history/RunTable";
import { GasificationResults } from "../gasification/GasificationResults";
import { FlowsheetResults } from "../process/FlowsheetResults";
import { PyrolysisResults } from "../pyrolysis/PyrolysisResults";

const INPUT_LABELS: Record<string, string> = {
  name: "Sample name",
  feedstock_type: "Feedstock type",
  data_source: "Data source",
  proximate_basis: "Proximate basis",
  moisture_ar: "Moisture (wt% ar)",
  volatile_matter: "Volatile matter (wt%, proximate basis)",
  fixed_carbon: "Fixed carbon (wt%, proximate basis)",
  ash: "Ash (wt%, proximate basis)",
  ultimate_basis: "Ultimate basis",
  carbon: "C (wt%, ultimate basis)",
  hydrogen: "H (wt%, ultimate basis)",
  nitrogen: "N (wt%, ultimate basis)",
  sulfur: "S (wt%, ultimate basis)",
  oxygen: "O (wt%, ultimate basis)",
  closure_tolerance: "Closure tolerance (± wt%)",
  particle_size_mm: "Particle size (mm)",
  bulk_density_kg_m3: "Bulk density (kg/m³)",
  feed_rate_kg_h: "Feed rate (kg/h)",
  hhv_measured_mj_kg: "HHV measured (MJ/kg, HHV basis)",
  hhv_basis: "HHV basis",
  hhv_condition: "HHV measurement condition",
  hhv_source: "HHV source",
  hhv_estimate_method: "HHV correlation estimate",
};

/** Options that only describe a measured HHV; hidden when none was entered. */
const HHV_OPTIONS = ["hhv_basis", "hhv_condition"];

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="break-inside-avoid border-t border-border py-5">
      <h3 className="label mb-3 !text-text-primary">
        <span className="text-accent">{String(n).padStart(2, "0")}</span> {title}
      </h3>
      {children}
    </section>
  );
}

function RunHeader({ run }: { run: RunOut }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 pb-4">
      <div>
        <div className="label text-accent">PYROVERSE · Simulation report</div>
        <h2 className="mt-1 text-[20px] font-semibold">{run.name}</h2>
        <p className="text-[12.5px] text-text-secondary">{KIND_LABEL[run.kind] ?? run.kind}</p>
      </div>
      <dl className="num grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-[11px]">
        <dt className="text-text-secondary">Run ID</dt>
        <dd>{run.id}</dd>
        <dt className="text-text-secondary">Recorded</dt>
        <dd>{formatTime(run.created_at)}</dd>
        <dt className="text-text-secondary">Model</dt>
        <dd>
          {run.model_id} {run.model_version}
        </dd>
        <dt className="text-text-secondary">Code version</dt>
        <dd>{run.code_version}</dd>
      </dl>
    </header>
  );
}

function FlowsheetReport({ run }: { run: RunOut }) {
  const r = run.outputs as unknown as FlowsheetOut;
  const i = run.inputs as Record<string, unknown>;
  const rows: [string, string][] = [
    ["Route", r.description],
    ["Feed (biomass run)", `${r.feed_name} · ${shortId(String(i.feed_run_id))}`],
    ["Feed rate", `${i.feed_rate_kg_h} kg/h (${i.feed_rate_basis === "db" ? "dry" : "as-received"})`],
    ["Units", r.units.map((u) => `${u.id} ${u.name}`).join(", ")],
  ];
  return (
    <article className="panel px-8 py-6">
      <RunHeader run={run} />
      <Section n={1} title="Configuration">
        <table className="w-full text-[12px]">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="border-b border-border last:border-0">
                <td className="py-1.5 pr-4 text-text-secondary">{k}</td>
                <td className="py-1.5 text-right">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section n={2} title="Streams, balances and validity">
        <FlowsheetResults r={r} />
      </Section>
      <Section n={3} title="Methods">
        <p className="text-[12px] text-text-secondary">
          Sequential solution of the template route with the verified unit models; references and assumptions of each unit are in
          its own model specification (biomass characterization, heating value, pyrolysis unit, gasification equilibrium) and in
          docs/methodology/process-flowsheet.md.
        </p>
      </Section>
    </article>
  );
}

function GasificationReport({ run }: { run: RunOut }) {
  const r = run.outputs as unknown as GasificationOut;
  const i = run.inputs as Record<string, unknown>;
  const agentLabel: Record<string, string> = { air: "Air", oxygen: "Oxygen", steam: "Steam", air_steam: "Air + steam" };
  const rows: [string, string][] = [
    ["Feed (biomass run)", `${r.feed_name} · ${shortId(String(i.feed_run_id))}`],
    ["Gasifying agent", agentLabel[String(i.agent)] ?? String(i.agent)],
    ["Equivalence ratio", i.equivalence_ratio == null ? "—" : String(i.equivalence_ratio)],
    ["Steam-to-biomass ratio", i.steam_to_biomass == null ? "—" : `${i.steam_to_biomass} kg/kg dry`],
    ["Temperature", i.temperature_mode === "adiabatic" ? `adiabatic (result ${r.temperature_c.value.toFixed(1)} °C)` : `${i.temperature_c} °C`],
    ["Pressure", `${i.pressure_kpa} kPa`],
    ["Feed rate", i.feed_rate_kg_h == null ? "not given (results per kg dry fuel)" : `${i.feed_rate_kg_h} kg/h (${i.feed_rate_basis === "db" ? "dry" : "as-received"})`],
    ["Ash heat capacity", i.ash_cp_kj_kg_k == null ? "not given (ash sensible heat excluded)" : `${i.ash_cp_kj_kg_k} kJ/(kg K)`],
  ];
  return (
    <article className="panel px-8 py-6">
      <RunHeader run={run} />
      <Section n={1} title="Input parameters">
        <table className="w-full text-[12px]">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="border-b border-border last:border-0">
                <td className="py-1.5 pr-4 text-text-secondary">{k}</td>
                <td className="num py-1.5 text-right">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section n={2} title="Results, balances and validity">
        <GasificationResults r={r} />
      </Section>
      <Section n={3} title="Methods and references">
        <ul className="text-[12px] text-text-secondary">
          {Object.entries(r.references).map(([k, v]) => (
            <li key={k} className="py-0.5">
              <span className="num text-text-primary">[{k}]</span> {v}
            </li>
          ))}
        </ul>
      </Section>
    </article>
  );
}

function PyrolysisReport({ run }: { run: RunOut }) {
  const r = run.outputs as unknown as PyrolysisOut;
  const i = run.inputs as Record<string, unknown>;
  const prog = i.programme as Record<string, number>;
  const products = (i.products ?? {}) as Record<string, unknown>;
  const gas = products.gas_composition_mol_pct as Record<string, number> | null | undefined;
  const rows: [string, string][] = [
    ["Feed (biomass run)", `${r.feed_name} · ${shortId(String(i.feed_run_id))}`],
    ["Feed rate", `${i.feed_rate_kg_h} kg/h (${i.feed_rate_basis === "db" ? "dry" : "as-received"})`],
    ["Temperature programme", `${prog.t0_c} → ${prog.tf_c} °C at ${prog.heating_rate_k_min} K/min, hold ${prog.hold_min} min`],
    ["Pressure", `${i.pressure_kpa} kPa`],
    ["Particle size", i.particle_size_mm == null ? "not reported" : `${i.particle_size_mm} mm`],
    ["Gas composition (mol%, dry, N₂-free)", gas ? Object.entries(gas).map(([k, v]) => `${k} ${v}`).join(", ") : "not available"],
    ["Char HHV", products.char_hhv_mj_kg == null ? "not available" : `${products.char_hhv_mj_kg} MJ/kg`],
    ["Tar HHV", products.tar_hhv_mj_kg == null ? "not available" : `${products.tar_hhv_mj_kg} MJ/kg`],
    ["Solid residue c_p", products.solid_cp_kj_kg_k == null ? "not available" : `${products.solid_cp_kj_kg_k} kJ/(kg K)`],
    ["Tar enthalpy rise", products.tar_enthalpy_rise_mj_kg == null ? "not available" : `${products.tar_enthalpy_rise_mj_kg} MJ/kg`],
  ];
  return (
    <article className="panel px-8 py-6">
      <RunHeader run={run} />
      <Section n={1} title="Input parameters">
        <table className="w-full text-[12px]">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="border-b border-border last:border-0">
                <td className="py-1.5 pr-4 text-text-secondary">{k}</td>
                <td className="num py-1.5 text-right">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
      <Section n={2} title="Results, balances and validity">
        <PyrolysisResults r={r} />
      </Section>
      <Section n={3} title="Methods and references">
        <ul className="text-[12px] text-text-secondary">
          {Object.entries(r.references).map(([k, v]) => (
            <li key={k} className="py-0.5">
              <span className="num text-text-primary">[{k}]</span> {v}
            </li>
          ))}
        </ul>
      </Section>
    </article>
  );
}

function BiomassReport({ run }: { run: RunOut }) {
  const r = asCharacterization(run);
  // Show inputs in a fixed, logical order (stored JSON key order is not meaningful).
  const order = Object.keys(INPUT_LABELS);
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length);
  const noMeasuredHhv = run.inputs.hhv_measured_mj_kg === null || run.inputs.hhv_measured_mj_kg === undefined;
  const usedEstimate = r.heating_value?.method === "channiwala_parikh_2002" || !!r.heating_value?.estimate_comparison;
  const inputs = Object.entries(run.inputs)
    .filter(([k, v]) => v !== null && v !== "" && !(noMeasuredHhv && HHV_OPTIONS.includes(k)))
    .sort(([a], [b]) => rank(a) - rank(b));
  const omitted = Object.entries(run.inputs).filter(([, v]) => v === null).map(([k]) => INPUT_LABELS[k] ?? k);
  return (
    <article className="panel px-8 py-6">
      <header className="flex flex-wrap items-start justify-between gap-4 pb-4">
        <div>
          <div className="label text-accent">PYROVERSE · Simulation report</div>
          <h2 className="mt-1 text-[20px] font-semibold">{run.name}</h2>
          <p className="text-[12.5px] text-text-secondary">{KIND_LABEL[run.kind] ?? run.kind}</p>
        </div>
        <dl className="num grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-[11px]">
          <dt className="text-text-secondary">Run ID</dt>
          <dd>{run.id}</dd>
          <dt className="text-text-secondary">Recorded</dt>
          <dd>{formatTime(run.created_at)}</dd>
          <dt className="text-text-secondary">Model</dt>
          <dd>
            {run.model_id} {run.model_version}
          </dd>
          <dt className="text-text-secondary">Code version</dt>
          <dd>{run.code_version}</dd>
          <dt className="text-text-secondary">Status</dt>
          <dd>{run.status}</dd>
        </dl>
      </header>

      <Section n={1} title="Input parameters">
        <table className="w-full text-[12px]">
          <tbody>
            {inputs.map(([k, v]) => (
              <tr key={k} className="border-b border-border last:border-0">
                <td className="py-1.5 pr-4 text-text-secondary">{INPUT_LABELS[k] ?? k}</td>
                <td className="num py-1.5 text-right">{String(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {omitted.length > 0 && <p className="mt-2 text-[11px] text-text-secondary">Not reported (not estimated): {omitted.join(", ")}.</p>}
      </Section>

      <Section n={2} title="Calculated results">
        <div className="grid gap-6">
          <ProximateTable r={r} />
          <UltimateTable r={r} />
        </div>
        {r.empirical_formula && (
          <p className="mt-4 text-[12.5px]">
            Atomic ratios (daf): H/C <span className="num">{fmt(r.atomic_ratios["H/C"]?.value, 3)}</span>, O/C{" "}
            <span className="num">{fmt(r.atomic_ratios["O/C"]?.value, 3)}</span> mol/mol · Empirical formula{" "}
            <span className="num text-accent-2">{r.empirical_formula}</span>
          </p>
        )}
        <h4 className="label mt-5 mb-2">Heating value</h4>
        <HeatingValuePanel hv={r.heating_value} />
      </Section>

      <Section n={3} title="Mass closure checks">
        {r.checks.length === 0 ? (
          <p className="text-[12px] text-text-secondary">No closure check: a component was calculated by difference.</p>
        ) : (
          <ul className="text-[12px]">
            {r.checks.map((c) => (
              <li key={c.name} className="flex justify-between border-b border-border py-1.5 last:border-0">
                <span className="text-text-secondary">{c.name}</span>
                <span className="num">
                  {fmt(c.total, 3)} / 100 ± {c.tolerance} <Badge tone={c.passed ? "ok" : "error"}>{c.passed ? "pass" : "fail"}</Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section n={4} title="Assumptions and limitations">
        <ul className="list-disc pl-5 text-[12px] text-text-secondary">
          {r.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
          {r.warnings.map((w) => (
            <li key={w} className="text-warn">
              {w}
            </li>
          ))}
          <li>
            {usedEstimate
              ? "Includes an HHV estimated with the Channiwala & Parikh (2002) correlation, labelled Corr: an estimate, not a measured value. No AI predictions are included in this run."
              : "Definitional and first-law calculations only: no empirical correlations, no AI predictions are included in this run."}
          </li>
        </ul>
      </Section>

      <Section n={5} title="Methods and references">
        <ul className="text-[12px] text-text-secondary">
          {Object.entries({ ...r.references, ...(r.heating_value?.references ?? {}) }).map(([k, v]) => (
            <li key={k} className="py-0.5">
              <span className="num text-text-primary">[{k}]</span> {v}
            </li>
          ))}
        </ul>
      </Section>

      <Section n={6} title="Provenance legend">
        <p className="text-[12px] text-text-secondary">
          <Badge>Input</Badge> value entered by the user on its reported basis · <Badge tone="accent">Calc</Badge> engineering
          calculation · <Badge tone="accent">Calc·Δ</Badge> calculated by difference
          {usedEstimate && (
            <>
              {" "}
              · <Badge tone="warn">Corr</Badge> estimated with a published correlation
            </>
          )}
          . AI predictions: none.
        </p>
      </Section>
    </article>
  );
}

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const runId = params.get("run");
  const runs = useQuery({ queryKey: ["runs", "all"], queryFn: () => api.allRuns(), retry: false });
  const run = useQuery({ queryKey: ["run", runId], queryFn: () => api.run(runId!), enabled: !!runId, retry: false });

  return (
    <div>
      <div className="no-print">
        <PageHeader
          code="REP-09"
          title="Reports"
          description="A traceable report for any recorded run: inputs, results with provenance, closure checks, assumptions and references. Use Print to save it as PDF."
          status={<ModuleStatusBadge status="live" milestone="M9" />}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {run.data && (
                <>
                  <a
                    href={api.runExportUrl(run.data.id, "pdf")}
                    download
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong/70 bg-raised/80 px-3 text-[12px] font-medium hover:border-accent-2 hover:text-accent-2"
                  >
                    <Download className="size-3.5" /> Export PDF
                  </a>
                  <a
                    href={api.runExportUrl(run.data.id, "xlsx")}
                    download
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong/70 bg-raised/80 px-3 text-[12px] font-medium hover:border-accent-2 hover:text-accent-2"
                  >
                    <Download className="size-3.5" /> Export Excel
                  </a>
                  <a
                    href={api.runExportUrl(run.data.id, "csv")}
                    download
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border-strong/70 bg-raised/80 px-3 text-[12px] font-medium hover:border-accent-2 hover:text-accent-2"
                  >
                    <Download className="size-3.5" /> Export CSV
                  </a>
                </>
              )}
              <Button variant="primary" icon={<Printer className="size-3.5" />} disabled={!run.data} onClick={() => window.print()}>
                Print / save PDF
              </Button>
            </div>
          }
        />
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[300px_1fr]">
        <Panel code="REP-SEL" title="Recorded runs" bodyClassName="p-0" className="no-print">
          {runs.data?.length === 0 && (
            <div className="p-4">
              <EmptyState title="No runs recorded" />
            </div>
          )}
          {runs.isError && <div className="p-4 text-[12px] text-error">Runs unavailable.</div>}
          <ul>
            {(runs.data ?? []).map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setParams({ run: r.id })}
                  className={`flex w-full flex-col border-b border-border px-4 py-2 text-left hover:bg-raised/40 ${r.id === runId ? "bg-raised shadow-[inset_2px_0_0_var(--color-accent)]" : ""}`}
                >
                  <span className="truncate text-[12.5px]">{r.name}</span>
                  <span className="num text-[10.5px] text-text-secondary">
                    {shortId(r.id)} · {formatTime(r.created_at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        <div>
          {!runId && <EmptyState title="Select a run">Choose a recorded run to generate its report.</EmptyState>}
          {run.isError && <EmptyState title="Run not found">{run.error.message}</EmptyState>}
          {run.data?.kind === "biomass_characterization" && <BiomassReport run={run.data} />}
          {run.data?.kind === "pyrolysis" && <PyrolysisReport run={run.data} />}
          {run.data?.kind === "gasification" && <GasificationReport run={run.data} />}
          {run.data?.kind === "flowsheet" && <FlowsheetReport run={run.data} />}
        </div>
      </div>
    </div>
  );
}
