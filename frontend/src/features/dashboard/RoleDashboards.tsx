import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Atom,
  BookOpen,
  Boxes,
  BrainCircuit,
  Calculator,
  Download,
  FileSpreadsheet,
  FileText,
  Flame,
  FlaskConical,
  GitCompareArrows,
  Sprout,
  Workflow,
} from "lucide-react";
import { Link } from "react-router";
import { api, type RunSummary } from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { EmptyState, Panel } from "../../components/ui/Panel";
import { formatTime, KIND_LABEL, shortId } from "../history/RunTable";

const STUDENT_STEPS = [
  {
    step: 1,
    title: "Explore biomass library & properties",
    module: "M1",
    to: "/biomass",
    icon: Sprout,
    summary: "Load a cited agricultural residue (rice husk, bagasse, wood) and convert proximate/ultimate analyses across ar, db, and daf bases.",
  },
  {
    step: 2,
    title: "Run guided pyrolysis kinetics",
    module: "M2",
    to: "/pyrolysis",
    icon: Flame,
    summary: "Track biochar, bio-oil (tar), and non-condensable gas yields over a heating programme (300–450 °C) with mass closure.",
  },
  {
    step: 3,
    title: "Simulate downdraft gasification",
    module: "M4",
    to: "/gasification",
    icon: Atom,
    summary: "Explore how equivalence ratio (ER), temperature (600–1200 °C), and agent (air, O₂, steam) shape syngas H₂/CO and cold gas efficiency.",
  },
  {
    step: 4,
    title: "Visualize process flowsheets",
    module: "M3",
    to: "/process",
    icon: Workflow,
    summary: "Connect reactors in integrated Routes A–D and inspect mass & energy Sankey diagrams stream by stream.",
  },
  {
    step: 5,
    title: "Explore the interactive 3D plant",
    module: "M6",
    to: "/twin",
    icon: Boxes,
    summary: "Inspect computed reactor temperatures, stream particle flows, and M2 kinetic playback inside the 3D Digital Twin.",
  },
];

const PARAMETER_GLOSSARY = [
  {
    term: "As-received (ar) vs. Dry (db) vs. Dry ash-free (daf)",
    meaning: "ar includes moisture and ash; db excludes moisture (standard for comparing fuels); daf represents only the organic combustible fraction.",
  },
  {
    term: "Volatile matter (VM) & Fixed carbon (FC)",
    meaning: "VM is the fraction released as gases and tars upon heating; FC is the solid combustible carbon remaining in char.",
  },
  {
    term: "Higher vs. Lower heating value (HHV / LHV)",
    meaning: "HHV includes latent heat of water condensation; LHV excludes it and reflects usable thermal energy when flue gas water stays vapour.",
  },
  {
    term: "Equivalence ratio (ER)",
    meaning: "Actual O₂ supplied divided by stoichiometric O₂ for complete combustion. Gasification typically operates at ER = 0.20–0.35.",
  },
  {
    term: "Cold gas efficiency (CGE)",
    meaning: "Chemical energy (LHV) in dry product syngas divided by feedstock chemical energy (LHV). Indicates conversion effectiveness.",
  },
  {
    term: "Mass & energy balance closure",
    meaning: "Verification that total mass, elements (C, H, O, N, S, ash), and enthalpy entering a reactor equal total outputs + heat duty.",
  },
];

export function StudentWorkspaceSection() {
  const lib = useQuery({ queryKey: ["feedstock-library"], queryFn: api.feedstockLibrary, retry: false });
  const verifiedRecords = (lib.data?.records ?? []).filter((r) => r.check.passes);

  return (
    <div className="flex flex-col gap-5" data-testid="student-dashboard">
      <Panel
        code="STU-01"
        title="Guided thermochemical learning pathway"
        actions={<Badge tone="cyan">Student workspace</Badge>}
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {STUDENT_STEPS.map(({ step, title, module, to, icon: Icon, summary }) => (
            <Link
              key={step}
              to={to}
              className="group flex flex-col justify-between gap-2.5 rounded-md border border-border bg-inset/60 p-3.5 transition-colors hover:border-accent-2 hover:bg-raised/40"
            >
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="num text-[11px] text-accent">Step {step} · {module}</span>
                  <Icon className="size-4 text-text-secondary group-hover:text-accent-2" aria-hidden />
                </div>
                <div className="text-[13px] font-medium text-text-primary group-hover:text-accent-2">{title}</div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-text-secondary">{summary}</p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11.5px] text-accent-2">
                Open module <ArrowRight className="size-3" />
              </span>
            </Link>
          ))}
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          code="STU-02"
          title="Cited biomass feedstock library"
          actions={
            <Link to="/biomass" className="label hover:!text-accent-2">
              Open characterization →
            </Link>
          }
        >
          {lib.isPending ? (
            <p className="text-[12.5px] text-text-secondary">Loading published feedstock records…</p>
          ) : verifiedRecords.length === 0 ? (
            <EmptyState title="Feedstock library unavailable">Start the backend API to browse published biomass compositions.</EmptyState>
          ) : (
            <ul className="flex flex-col gap-2">
              {verifiedRecords.map((rec) => (
                <li key={rec.id} className="flex items-center justify-between gap-3 rounded border border-border/70 bg-inset/50 px-3 py-2 text-[12px]">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-text-primary">{rec.label}</div>
                    <div className="truncate text-[11px] text-text-secondary">
                      {rec.reference?.key} · {rec.location}
                    </div>
                  </div>
                  <Link
                    to="/biomass"
                    className="shrink-0 text-[11.5px] text-accent-2 hover:underline"
                  >
                    Load in M1 →
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          code="STU-03"
          title="Key engineering parameters explained"
          actions={<BookOpen className="size-4 text-accent" aria-hidden />}
        >
          <dl className="flex flex-col gap-2.5 text-[12px]">
            {PARAMETER_GLOSSARY.map((item) => (
              <div key={item.term} className="border-b border-border/60 pb-2 last:border-0 last:pb-0">
                <dt className="font-medium text-text-primary">{item.term}</dt>
                <dd className="mt-0.5 text-[11.5px] leading-relaxed text-text-secondary">{item.meaning}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>
    </div>
  );
}

export function ResearcherWorkspaceSection() {
  const workflows = useQuery({ queryKey: ["workflows"], queryFn: api.workflows, retry: false });
  const studies = useQuery({ queryKey: ["optimize-studies"], queryFn: api.optimizeStudies, retry: false });
  const refs = useQuery({ queryKey: ["references"], queryFn: api.references, retry: false });

  return (
    <div className="flex flex-col gap-5" data-testid="researcher-dashboard">
      <Panel
        code="RES-01"
        title="Scientific research workflows"
        actions={<Badge tone="accent">Researcher workspace</Badge>}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Link to="/workflow" className="group flex flex-col justify-between gap-2 rounded-md border border-border bg-inset/60 p-3.5 hover:border-accent-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="num text-[11px] text-accent">WFL-00</span>
                <FileSpreadsheet className="size-4 text-accent-2" aria-hidden />
              </div>
              <div className="text-[13px] font-medium text-text-primary">Batch dataset import &amp; M0–M8</div>
              <p className="mt-1 text-[11.5px] text-text-secondary">
                Upload CSV/XLSX (up to 50,000 rows), auto-map columns, normalize units/bases, validate closure, and export reports.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[11.5px] text-accent-2">Open pipeline <ArrowRight className="size-3" /></span>
          </Link>

          <Link to="/research" className="group flex flex-col justify-between gap-2 rounded-md border border-border bg-inset/60 p-3.5 hover:border-accent-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="num text-[11px] text-accent">RES-VAL</span>
                <FlaskConical className="size-4 text-accent-2" aria-hidden />
              </div>
              <div className="text-[13px] font-medium text-text-primary">Experimental vs. simulated validation</div>
              <p className="mt-1 text-[11.5px] text-text-secondary">
                Parity plots, MAE/RMSE metrics against Gil et al. (2022) Zenodo 7358117, and full DOI provenance library.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[11.5px] text-accent-2">Inspect validation <ArrowRight className="size-3" /></span>
          </Link>

          <Link to="/ai" className="group flex flex-col justify-between gap-2 rounded-md border border-border bg-inset/60 p-3.5 hover:border-accent-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="num text-[11px] text-accent">AIM-07</span>
                <BrainCircuit className="size-4 text-accent-2" aria-hidden />
              </div>
              <div className="text-[13px] font-medium text-text-primary">AI/ML evaluation &amp; conformal CI</div>
              <p className="mt-1 text-[11.5px] text-text-secondary">
                Grouped CV, held-out MAE/R², 90% split-conformal intervals, leakage audits, and curated dataset SHA-256.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[11.5px] text-accent-2">View model cards <ArrowRight className="size-3" /></span>
          </Link>

          <Link to="/scenarios" className="group flex flex-col justify-between gap-2 rounded-md border border-border bg-inset/60 p-3.5 hover:border-accent-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="num text-[11px] text-accent">SCN-08</span>
                <GitCompareArrows className="size-4 text-accent-2" aria-hidden />
              </div>
              <div className="text-[13px] font-medium text-text-primary">Optimization &amp; sensitivity studies</div>
              <p className="mt-1 text-[11.5px] text-text-secondary">
                {studies.data ? `${studies.data.length} saved NSGA-II study(ies)` : "NSGA-II multi-objective Pareto studies"} + 1-variable sensitivity sweeps in Twin.
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[11.5px] text-accent-2">Open studies <ArrowRight className="size-3" /></span>
          </Link>
        </div>
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel
          code="RES-02"
          title="Recent automated dataset workflows & exports"
          actions={
            <Link to="/workflow" className="label hover:!text-accent-2">
              New upload →
            </Link>
          }
          bodyClassName="p-0"
        >
          {workflows.isPending ? (
            <p className="p-4 text-[12px] text-text-secondary">Loading workflows…</p>
          ) : !workflows.data || workflows.data.length === 0 ? (
            <div className="p-4">
              <EmptyState title="No dataset workflows yet">Upload an Excel or CSV dataset to run automated validation and M0–M8 simulations.</EmptyState>
            </div>
          ) : (
            <table className="w-full text-[12px]">
              <thead>
                <tr className="label border-b border-border text-left">
                  <th className="px-3 py-2 font-normal">Workflow</th>
                  <th className="px-3 py-2 font-normal">Rows</th>
                  <th className="px-3 py-2 font-normal">Status</th>
                  <th className="px-3 py-2 text-right font-normal">Exports</th>
                </tr>
              </thead>
              <tbody>
                {workflows.data.slice(0, 5).map((wf) => (
                  <tr key={wf.id} className="border-b border-border last:border-0 hover:bg-raised/40">
                    <td className="px-3 py-2">
                      <Link to={`/workflow?id=${wf.id}`} className="font-medium text-text-primary hover:text-accent-2">
                        {wf.name}
                      </Link>
                    </td>
                    <td className="num px-3 py-2 text-text-secondary">
                      {wf.accepted_feedstocks}/{wf.total_rows}
                    </td>
                    <td className="px-3 py-2">
                      <Badge tone={wf.status === "completed" ? "ok" : wf.status === "failed" ? "error" : "warn"}>
                        {wf.status.replace(/_/g, " ")}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <span className="inline-flex items-center gap-2 text-[11px]">
                        <a href={api.workflowExportUrl(wf.id, "pdf")} download className="text-accent-2 hover:underline">PDF</a>
                        <a href={api.workflowExportUrl(wf.id, "xlsx")} download className="text-accent-2 hover:underline">XLSX</a>
                        <a href={api.workflowExportUrl(wf.id, "csv")} download className="text-accent-2 hover:underline">CSV</a>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>

        <Panel
          code="RES-03"
          title="Cited scientific references & DOI provenance"
          actions={
            <Link to="/research" className="label hover:!text-accent-2">
              Full provenance →
            </Link>
          }
        >
          {refs.isPending ? (
            <p className="text-[12px] text-text-secondary">Loading citations…</p>
          ) : !refs.data || refs.data.length === 0 ? (
            <EmptyState title="References unavailable">Backend reference registry could not be loaded.</EmptyState>
          ) : (
            <ul className="flex max-h-[240px] flex-col gap-2 overflow-y-auto text-[11.5px]">
              {refs.data.slice(0, 6).map((ref) => (
                <li key={ref.key} className="border-b border-border/60 pb-2 last:border-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="num font-medium text-accent">{ref.key}</span>
                    {ref.doi && (
                      <a
                        href={ref.url ?? `https://doi.org/${ref.doi}`}
                        target="_blank"
                        rel="noreferrer"
                        className="num text-[10.5px] text-accent-2 hover:underline"
                      >
                        doi:{ref.doi}
                      </a>
                    )}
                  </div>
                  <p className="mt-0.5 text-text-secondary">{ref.citation}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

export function EngineerWorkspaceSection({ runs }: { runs: RunSummary[] }) {
  const processRuns = runs.filter((r) => r.kind === "flowsheet" || r.kind === "gasification" || r.kind === "pyrolysis").slice(0, 6);

  const actions = [
    { code: "PRC-02", title: "Process flowsheet (Routes A–D)", to: "/process", icon: Workflow, desc: "Configure integrated pyrolysis–gasification flowsheets, stream tables, and mass/energy Sankey diagrams." },
    { code: "GAS-04", title: "Gasification reactor & syngas", to: "/gasification", icon: Atom, desc: "Manage agent (air, O₂, steam), temperature, ER, pressure, gas composition, LHV, and CGE." },
    { code: "PYR-03", title: "Pyrolysis reactor kinetics", to: "/pyrolysis", icon: Flame, desc: "Configure temperature programmes, heating rates, hold times, and product mass/energy yields." },
    { code: "ENG-05", title: "M5 Balance audit & anomalies", to: "/calculations", icon: Calculator, desc: "Verify C/H/O/N/S/ash & energy closures, run gas mixing/heating, and inspect physics anomaly checks." },
    { code: "DTW-06", title: "3D Plant Digital Twin", to: "/twin", icon: Boxes, desc: "Inspect equipment temperatures, stream particle flows, what-if states, and sensitivity sweeps." },
    { code: "SCN-08", title: "NSGA-II Pareto optimization", to: "/scenarios", icon: GitCompareArrows, desc: "Optimize CGE vs. external heat demand Q⁺ with two-call M4/M3/M5 verification." },
  ];

  return (
    <div className="flex flex-col gap-5" data-testid="engineer-dashboard">
      <Panel
        code="ENG-01"
        title="Process engineering operations console"
        actions={<Badge tone="ok">Process engineer workspace</Badge>}
      >
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {actions.map(({ code, title, to, icon: Icon, desc }) => (
            <Link key={code} to={to} className="group flex flex-col justify-between gap-2 rounded-md border border-border bg-inset/60 p-3.5 hover:border-accent-2">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="num text-[11px] text-accent">{code}</span>
                  <Icon className="size-4 text-text-secondary group-hover:text-accent-2" aria-hidden />
                </div>
                <div className="text-[13px] font-medium text-text-primary group-hover:text-accent-2">{title}</div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-text-secondary">{desc}</p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11.5px] text-accent-2">Launch workspace <ArrowRight className="size-3" /></span>
            </Link>
          ))}
        </div>
      </Panel>

      <Panel
        code="ENG-02"
        title="Recent process simulations — balance audit, 3D Twin & engineering exports"
        actions={
          <Link to="/reports" className="label hover:!text-accent-2">
            Calculation reports →
          </Link>
        }
        bodyClassName="p-0 overflow-x-auto"
      >
        {processRuns.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No process simulations recorded yet">
              Run a flowsheet, gasification, or pyrolysis simulation to audit balances and inspect the 3D Digital Twin.
            </EmptyState>
          </div>
        ) : (
          <table className="w-full text-[12px]">
            <thead>
              <tr className="label border-b border-border text-left">
                <th className="px-4 py-2 font-normal">Run</th>
                <th className="px-4 py-2 font-normal">Process</th>
                <th className="px-4 py-2 font-normal">Model</th>
                <th className="px-4 py-2 font-normal">Recorded</th>
                <th className="px-4 py-2 text-right font-normal">Engineering actions</th>
              </tr>
            </thead>
            <tbody>
              {processRuns.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-raised/40">
                  <td className="px-4 py-2 font-medium text-text-primary">
                    {r.name} <span className="num text-[10.5px] text-text-secondary">· {shortId(r.id)}</span>
                  </td>
                  <td className="px-4 py-2 text-text-secondary">{KIND_LABEL[r.kind] ?? r.kind}</td>
                  <td className="num px-4 py-2 text-[11px] text-text-secondary">{r.model_id}</td>
                  <td className="num px-4 py-2 text-[11px] text-text-secondary">{formatTime(r.created_at)}</td>
                  <td className="px-4 py-2 text-right">
                    <span className="inline-flex flex-wrap items-center justify-end gap-2.5 text-[11.5px]">
                      <Link to={`/calculations?run=${r.id}`} className="text-accent-2 hover:underline">M5 Audit</Link>
                      <Link to={`/twin?run=${r.id}`} className="text-accent-2 hover:underline">3D Twin</Link>
                      <Link to={`/reports?run=${r.id}`} className="inline-flex items-center gap-1 text-accent-2 hover:underline">
                        <FileText className="size-3" /> Report
                      </Link>
                      <a href={api.runExportUrl(r.id, "pdf")} download className="inline-flex items-center gap-1 text-text-secondary hover:text-accent-2">
                        <Download className="size-3" /> PDF
                      </a>
                      <a href={api.runExportUrl(r.id, "xlsx")} download className="text-text-secondary hover:text-accent-2">
                        XLSX
                      </a>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

