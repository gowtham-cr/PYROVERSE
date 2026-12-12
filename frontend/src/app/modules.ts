import {
  Activity,
  Atom,
  Boxes,
  BrainCircuit,
  Calculator,
  FileText,
  Flame,
  FlaskConical,
  GitCompareArrows,
  History,
  LayoutDashboard,
  type LucideIcon,
  Rocket,
  Sprout,
  Workflow,
} from "lucide-react";

/**
 * live:    working with real calculations or real stored data.
 * partial: working UI and inputs; the engineering model behind it is not built yet.
 * planned: not built yet.
 */
export type ModuleStatus = "live" | "partial" | "planned";

export interface ModuleDef {
  path: string;
  code: string;
  label: string;
  group: string;
  icon: LucideIcon;
  milestone: string;
  status: ModuleStatus;
  summary: string;
  available: string;
}

export const MODULES: ModuleDef[] = [
  {
    path: "/",
    code: "SYS-00",
    label: "Dashboard",
    group: "Overview",
    icon: LayoutDashboard,
    milestone: "M0",
    status: "live",
    summary: "Platform status, recorded runs and module readiness.",
    available: "Live service status, run counts, recent runs, model registry.",
  },
  {
    path: "/workflow",
    code: "WFL-00",
    label: "Automated workflow",
    group: "Overview",
    icon: Rocket,
    milestone: "M0–M8",
    status: "live",
    summary: "One-upload automated M0–M8 pipeline, unified results dashboard and PDF/Excel/CSV exports.",
    available: "Automatic Excel/CSV column & unit detection, 3-tier validation, full M1–M8 execution, embedded 3D Digital Twin and downloadable PDF/Excel/CSV reports.",
  },
  {
    path: "/biomass",
    code: "BIO-01",
    label: "Biomass",
    group: "Characterization",
    icon: Sprout,
    milestone: "M1",
    status: "live",
    summary: "Proximate and ultimate analysis on as-received, dry and dry ash-free bases.",
    available: "Basis conversion (ASTM D3180), O by difference, atomic ratios, closure checks, measured & correlation HHV/LHV, cited feedstock library, saved runs, and batch import from CSV and Excel (.xlsx).",
  },
  {
    path: "/process",
    code: "PRC-02",
    label: "Process configuration",
    group: "Process",
    icon: Workflow,
    milestone: "M3",
    status: "live",
    summary: "Integrated pyrolysis–gasification flowsheet with configurable routing.",
    available: "Template routes A–D over the verified M1, M2 and M4 models with stream table, mass and energy Sankey diagrams and per-unit closure checks. Condenser, combustor, reformer and heat recovery not modelled yet.",
  },
  {
    path: "/pyrolysis",
    code: "PYR-03",
    label: "Pyrolysis",
    group: "Process",
    icon: Flame,
    milestone: "M2",
    status: "live",
    summary: "Kinetic pyrolysis with mass and energy closure.",
    available: "Primary kinetics (Thurner, Mann & Beck 1980) along a temperature programme, mass balance and energy balance from measured product data.",
  },
  {
    path: "/gasification",
    code: "GAS-04",
    label: "Gasification",
    group: "Process",
    icon: Atom,
    milestone: "M4",
    status: "live",
    summary: "Downdraft gasifier: equilibrium baseline, then 1-D zone model.",
    available: "0-D equilibrium (Gibbs minimization with solid carbon, NASA data verified against NIST-JANAF, 600–1200 °C) with yields, heating value, carbon conversion, cold gas efficiency and balances. 1-D zone model planned.",
  },
  {
    path: "/calculations",
    code: "ENG-05",
    label: "Engineering calculations",
    group: "Process",
    icon: Calculator,
    milestone: "M5",
    status: "live",
    summary: "Mass, element and energy balances of saved runs; stream mixing and enthalpy.",
    available: "Balance audit of saved pyrolysis, gasification and flowsheet runs (C, H, O, N, S, ash; unit and overall closure; element flows by difference; physics-based anomaly checks), and adiabatic or set-temperature mixing, heating and cooling of gas streams with a water dew-point guard.",
  },
  {
    path: "/twin",
    code: "DTW-06",
    label: "Digital Twin",
    group: "Analysis",
    icon: Boxes,
    milestone: "M6",
    status: "live",
    summary: "3D virtual twin driven by stored simulation results.",
    available: "Saved pyrolysis, gasification and flowsheet runs in 3D: units at their computed temperatures, particle density from computed mass flows, playback of the computed pyrolysis time series, inspector with M5 closure. Conceptual geometry; spatial fields need the 1-D zone model.",
  },
  {
    path: "/analytics",
    code: "ANL-05",
    label: "Analytics",
    group: "Analysis",
    icon: Activity,
    milestone: "M5",
    status: "live",
    summary: "Charts generated from recorded run results.",
    available: "Charts from saved biomass runs; more chart types as models are added.",
  },
  {
    path: "/scenarios",
    code: "SCN-08",
    label: "Scenario comparison",
    group: "Analysis",
    icon: GitCompareArrows,
    milestone: "M8",
    status: "live",
    summary: "Side-by-side comparison of recorded runs and NSGA-II gasification optimization.",
    available: "Side-by-side comparison of saved biomass runs plus M8 G1 multi-objective NSGA-II optimization (CGE vs external heat demand Q⁺) with independent two-call M4/M3/M5 verification, 2D grid check, hypervolume history and save-as-run.",
  },
  {
    path: "/ai",
    code: "AIM-07",
    label: "AI models",
    group: "Analysis",
    icon: BrainCircuit,
    milestone: "M7",
    status: "live",
    summary: "Prediction models trained on open experimental data, validated on held-out groups.",
    available: "HHV baselines from ultimate analysis (720 rows, 579 groups) and proximate analysis (574 rows, 463 groups) with grouped validation, held-out test, 90 % conformal intervals, applicability domain checks and full dataset provenance. Gasification and pyrolysis ML models pending independent multi-study open data.",
  },
  {
    path: "/research",
    code: "RES-01",
    label: "Research validation",
    group: "Analysis",
    icon: FlaskConical,
    milestone: "M4/M7",
    status: "live",
    summary: "Experimental vs. simulated gasification parity benchmark, error metrics, dataset SHA-256 and DOI citations.",
    available: "30-run Gil et al. (2022) experimental benchmark against verified M4 0-D equilibrium with H₂/CO/CO₂/CH₄/yield parity charts, MAE/RMSE/bias metrics, open dataset provenance and peer-reviewed DOI references.",
  },
  {
    path: "/reports",
    code: "REP-09",
    label: "Reports",
    group: "Records",
    icon: FileText,
    milestone: "M9",
    status: "live",
    summary: "Traceable reports generated from stored runs.",
    available: "Per-run report with inputs, outputs, provenance, checks and references; print or save as PDF.",
  },
  {
    path: "/history",
    code: "HIS-10",
    label: "Run history",
    group: "Records",
    icon: History,
    milestone: "M0",
    status: "live",
    summary: "All recorded runs with model and code versions.",
    available: "Full run list; open, reload or compare any run.",
  },
];

export const GROUPS = ["Overview", "Characterization", "Process", "Analysis", "Records"];

export function moduleFor(pathname: string): ModuleDef | undefined {
  return MODULES.filter((m) => m.path !== "/").find((m) => pathname.startsWith(m.path)) ?? MODULES.find((m) => m.path === pathname);
}
