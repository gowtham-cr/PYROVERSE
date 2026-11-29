# PYROVERSE — System Architecture

**AI-Powered Biomass Gasification & Digital Twin Simulation Platform**
Problem statement: EYICPS#78 — Energy — Scale-up and digital-twin simulation for gas generation and pyrolysis systems. Theme: Agriculture.

| | |
|---|---|
| Document version | 1.0 (approved for Milestone 0, 2026-11-28) |
| Requirements source | PYROVERSE Master SRS v0.1 |
| Decision log | [decisions.md](decisions.md) |
| ADRs | [adr/](adr/) |

---

## 0. Guiding principles

1. **Scientific correctness over appearance.** No invented equations, parameters, experimental data or model accuracy.
2. **Traceability.** Every scientific number links to a reference, a model version and a parameter-set version.
3. **Engineering calculations and ML predictions are always distinguished.** Every value carries a `provenance` tag: `engineering_calculation`, `ml_prediction`, `hybrid`, `experimental`, `user_input` or `estimated_correlation`.
4. **Missing data is never invented.** Missing properties stay `null`. Estimation by correlation happens only on explicit user choice and is labelled.
5. **Verification, literature reproduction and experimental validation are separate activities** with separate suites and reports (§9).
6. **One module at a time.** Each engineering model starts with a Model Specification Document (MSD, [methodology/README.md](methodology/README.md)) approved by the project team before implementation.
7. **Modularity.** Physics, ML, optimization, API and UI are separate, independently testable packages.

---

## 1. System architecture

```
┌──────────────────────────── Frontend (React + TS + Vite) ─────────────────────────────┐
│ Dashboard │ Biomass │ Process (PFD) │ Results & charts │ 3D Twin │ Scenarios │ Reports │
│        state: TanStack Query (server data) + Zustand (UI, user mode, playback)        │
└───────────────────────────────────────┬────────────────────────────────────────────────┘
                                        │ REST /api/v1 + SSE (job progress), OpenAPI-typed client
┌───────────────────────────────────────▼────────────────────────────────────────────────┐
│ API layer (FastAPI): validation, auth, job submission. No science in this layer.       │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ Service layer: orchestration, persistence, versioning, report assembly                 │
├──────────────┬────────────────┬──────────────────┬───────────────┬─────────────────────┤
│ pyroverse_sim│ pyroverse_ml   │ pyroverse_opt    │ report engine │ job worker (RQ)     │
│ physics +    │ datasets, train│ scenarios,       │ HTML → PDF    │ zone models, optim.,│
│ flowsheet    │ evaluate, infer│ NSGA-II          │ (WeasyPrint)  │ training            │
└──────────────┴────────────────┴──────────────────┴───────────────┴─────────────────────┘
                                        │
             PostgreSQL (Supabase managed; local Postgres container in development)
             + object storage (reports, model artifacts)
```

| Decision | Reason |
|---|---|
| `pyroverse_sim` is a standalone package with no web or database imports | Testable in isolation; reusable from API, ML, optimization and notebooks |
| Layered backend (API → services → libraries) | Thin API; deterministic, pure science |
| Fast models synchronous; slow models via Redis + RQ worker | No HTTP timeouts; responsive UI |
| Monorepo with OpenAPI → generated TypeScript types | Frontend and backend contracts cannot drift |
| Every run stores model version, parameter-set version, git hash, seed | Bit-for-bit reproducible runs and reports |
| Backend, worker and report engine run in Linux containers, also in development | Cantera wheels need glibc ≥ 2.28; RQ workers need `fork`; WeasyPrint needs Pango. See [ADR-0003](adr/0003-linux-containers.md) |

**Terminology.** Without a physical plant and live data link, v1 is a **simulation-driven virtual twin**. A data-ingestion interface (replay of experimental or sensor CSV) is designed so it can become a coupled digital twin later.

---

## 2. Repository structure

```
PYROVERSE/
├── docs/                      architecture, decisions, ADRs, methodology (MSDs), validation reports
├── backend/                   FastAPI application (app/), Alembic migrations, tests
├── packages/
│   ├── pyroverse_sim/         physics library: biomass, thermo, pyrolysis, gasification,
│   │                          flowsheet, scaleup, params (cited YAML parameter sets)
│   ├── pyroverse_ml/          datasets, features, models, training, evaluation
│   └── pyroverse_opt/         scenarios, optimizers
├── frontend/                  React app: theme, features, charts, twin, stores
├── data/
│   ├── raw/                   literature datasets as extracted, with source metadata
│   ├── curated/               harmonized datasets
│   └── validation/            independent experimental hold-out sets (never trained on)
├── spikes/                    time-boxed technical investigations (e.g. Cantera)
├── notebooks/                 exploration and paper reproduction only
├── infra/                     Dockerfiles, compose, CI helpers
└── .github/workflows/         CI
```

---

## 3. Scientific methodology (summary)

Detailed equations, parameters and validity ranges are written per model in an MSD before implementation. The summaries below set the direction only.

### 3.1 Biomass characterization
- Proximate (moisture, VM, FC, ash), ultimate (C, H, N, S; O by difference, flagged as such), optional lignocellulosic composition, particle size, bulk density, feed rate, HHV/LHV.
- Explicit bases: as-received (ar), dry (db), dry ash-free (daf). **Every stored value carries its basis.**
- Measurement standards recorded where known (e.g. ASTM E871, E872, E1755, D5373).
- HHV: measured value preferred. Otherwise, on explicit user choice, Channiwala & Parikh (2002) correlation, labelled `estimated_correlation` with its published error.
- Derived: H/C, O/C atomic ratios; empirical formula CHₓOᵧN_zS_w for balances.
- Feedstock catalogue (rice husk, coconut shell, sugarcane bagasse, groundnut shell, wood chips, sawdust, corn stalks, others) seeded only from cited sources (e.g. Phyllis2, named papers).

### 3.2 Pyrolysis
- Kinetics: competitive Shafizadeh–Chin-type scheme with secondary tar cracking; Arrhenius parameter sets from published sources, several sets shown side by side. Component-based CRECK scheme (Ranzi et al. 2008; Debiagi et al. 2015) as an advanced tier.
- Product composition and energy closure: documented product-distribution model (candidate: Neves et al. 2011, *Prog. Energy Combust. Sci.*) within its stated range — **pending approval, decision D-4**.
- Stiff ODEs with `scipy.integrate.solve_ivp` (BDF/Radau).
- Heat of pyrolysis computed from the enthalpy balance; compared to literature ranges.
- Limits flagged: thermally-thin particle assumption (Biot / pyrolysis number check), near-atmospheric parameter validity, kinetic "tar" ≠ condensed bio-oil.

### 3.3 Gasification (downdraft first)
- **Baseline:** 0-D thermodynamic equilibrium by Gibbs minimization with Cantera 3.2 (M0 spike passed, [spikes/cantera/README.md](../spikes/cantera/README.md)), with a stoichiometric equilibrium cross-check (water–gas shift + methanation). Gas + solid-carbon multiphase equilibrium for char. Usage rules from the spike: graphite gets a constant-volume equation of state; `gibbs` multiphase solver; every equilibrium state is post-checked (affinities, element balance, carbon activity) and rejected on failure; literature comparisons convert the 1 atm data reference pressure to 1 bar.
- **Known limits displayed:** equilibrium over-predicts H₂/CO, under-predicts CH₄, predicts no tar ("not estimated by this model"). Published corrections only as labelled empirical corrections.
- **Advanced:** 1-D steady-state downdraft zone model — drying, pyrolysis (uses §3.2), oxidation, reduction with char–gas kinetics (structure after Giltrap et al. 2003; Sharma 2008; rates per MSD).
- Outputs: composition with explicit basis (dry/wet, N₂-included/free) and fraction type (mol, vol, mass), gas yield, LHV/HHV, cold gas efficiency, carbon conversion, residual char, balances.
- Architecture supports updraft later (shared reactor interface); fluidized bed as a future extension.

### 3.4 Integrated flowsheet
- Typed stream objects: T, p, component flows; gas species; pseudo-components (biomass, char, bio-oil/tar, ash) with elemental composition and heating value.
- Common enthalpy reference: elements at 298.15 K; pseudo-component enthalpy of formation from HHV and elemental composition.
- Unit operations: feeder/dryer, pyrolyzer, char/vapour separator, condenser, vapour reformer, gasifier, combustor, heat exchanger, mixer, splitter, product collector.
- Typed ports (solid / gas / vapour / liquid / heat); physically invalid connections are rejected with an explanation.
- Sequential-modular solution in topological order; loops (heat recovery) via tear streams with Wegstein acceleration; non-converged runs show no results.
- Element, mass and energy closure per unit and per flowsheet; failures are flagged.
- Incremental recalculation by hashing unit inputs: only changed units and their downstream units recompute.

### 3.5 Scale-up
Reactor sizing from documented design methods (e.g. Reed & Das 1988), labelled as design heuristics. Feeds twin geometry. Placement in the roadmap: decision D-6.

---

## 4. AI and data strategy

- **Data:** published experimental data with DOI, table/figure reference, reactor type, scale, analysis basis, units and `data_origin` (experimental / simulated / synthetic) on every row. No fabricated experimental data. Synthetic data, if used for development, is labelled and never counted as experimental validation.
- **Workflow:** collect → normalize units and bases → check missing/inconsistent values → deduplicate → split by **study** (grouped k-fold, leave-one-study-out) → train candidates → compare metrics → validate on held-out studies → register version → serve through API.
- **Tasks and candidates:**
  - Gas composition (H₂, CO, CO₂, CH₄): Random Forest, XGBoost, ANN (scikit-learn MLP), with linear baseline and a hybrid equilibrium-residual model.
  - Pyrolysis yields (char, oil, gas): same candidates.
  - Anomaly detection: physics-based checks first; Isolation Forest later on clearly labelled simulated fault data and validated datasets.
  - Optimization: NSGA-II (pymoo) on the physics model; ML surrogates only inside their applicability domain, with final candidates re-verified by physics.
- **Safeguards:** compositional outputs in log-ratio space; applicability-domain checks; conformal or GP uncertainty on every prediction; metrics reported as obtained.
- PyTorch is excluded unless results justify it.

---

## 5. Database (PostgreSQL / Supabase)

Schema owned by SQLAlchemy models + Alembic migrations so it stays portable between local Postgres and Supabase. Main tables (introduced in the milestone that needs them):

`references`, `users`/`projects`, `feedstocks`, `feedstock_analyses` (basis required), `parameter_sets`, `flowsheets`, `simulation_runs` (inputs JSONB, model version, parameter set, code hash, seed, status), `simulation_results` (KPIs, balance closure, warnings, provenance), `result_series`, `ml_datasets`, `ml_dataset_rows` (study group, data origin), `ml_models` (registry), `predictions`, `optimization_studies`, `optimization_candidates`, `reports`.

JSONB for evolving inputs/parameters; typed columns for queried KPIs; row-level security per project once auth is enabled.

---

## 6. API (`/api/v1`)

Areas: `health`, `feedstocks`, `biomass`, `pyrolysis`, `gasification`, `flowsheets`, `jobs` (+ SSE events), `runs` (+ series, compare), `models/{id}/card`, `ml`, `anomaly`, `optimize`, `twin/{run_id}/timeline|geometry`, `reports`.

Every result uses one envelope: `{ value, unit, provenance, basis?, assumptions[], warnings[], model_version }`. SI internally (Pint at the boundary).

---

## 7. Visualization

- ECharts with one registered dark theme.
- **Chart registry:** each chart is a rule matching result series/units; charts appear only when their data exists. Count follows the available outputs.
- Types: line, bar, pie, scatter, heatmap, time series, temperature profile, Sankey (material/energy), actual-vs-predicted, Pareto.
- Fixed colour per species across all charts; colour-blind-safe categorical palette; perceptually uniform scientific colour map for temperature; no rainbow/jet.
- Provenance encoded in line style: calculation = solid; ML = dashed + uncertainty band; experimental = hollow markers.
- Report charts rendered server-side (matplotlib) from the same stored series.

---

## 8. 3D Digital Twin (v1: steady state)

- React Three Fiber + drei; scene generated from the flowsheet (feeder, pyrolyzer, transfer lines, gasifier, outlets, collectors).
- Geometry from scale-up parameters; zone boundaries from model results.
- Temperature field from computed profiles with an on-screen scale in K/°C.
- Biomass and gas particles move at computed velocities; colours follow conversion and composition.
- Frontend only plays back stored state; it never generates physics.
- Badges per element: **simulated spatial result** (1-D profiles exist) or **conceptual representation** (0-D units drawn uniformly).
- Controls: play, pause, reset, speed, scrubber, orbit/zoom/pan, equipment selection and inspection.
- Transient model + twin v2 planned as an extension.

---

## 9. Testing and validation

| Suite | Question | Location |
|---|---|---|
| Verification | Does the code solve the stated equations correctly? (unit, conservation/property-based, cross-model) | `packages/*/tests/verification` |
| Literature reproduction | Do we reproduce published *model* results? | `packages/*/tests/reproduction` |
| Experimental validation | Does the model match independent *experiments*? | `packages/*/tests/validation` + `docs/validation/` |
| ML evaluation | Grouped CV, held-out studies, domain checks | `packages/pyroverse_ml/tests` |
| API | Contract and integration tests | `backend/tests` |
| Frontend | Components, theme contrast (Vitest); end-to-end (Playwright) | `frontend/src/**/*.test.ts(x)` |

CI runs all suites on every push.

---

## 10. UI / UX (mandatory dark theme)

- Design tokens as CSS variables in `frontend/src/theme/`, mapped into Tailwind; dark is the only theme; `color-scheme: dark` on the root.
- Palette (source of truth: `frontend/src/theme/theme.css`): base `#070B14`, panel `#0F172A`, raised `#162033`, inset `#0B1220`, border `#1E293B`, strong border `#64748B`, text `#F1F5F9` / `#94A3B8`, emerald `#10B981`, cyan `#22D3EE`, warning `#F59E0B`, error `#FB7185`.
- WCAG 2.2 AA contrast enforced by an automated test on token pairs. The test changed two proposed values: error `#F43F5E` (4.44:1 on raised panels) and strong border `#334155` (below 3:1 for input outlines).
- Inter for UI, JetBrains Mono with tabular numerals for values; units always shown.
- Motion 150–250 ms; `prefers-reduced-motion` respected; values never animate through numbers that were not calculated.
- User modes (Student / Researcher / Engineer) change the level of detail shown, never the physics.
- PDF reports: decision D-9.

---

## 11. Milestones

| M | Deliverable |
|---|---|
| **M0** | Repo, monorepo, containers, database + migrations, API skeleton with envelope, CI, dark design system, user-mode framework, Cantera spike |
| M1 | Biomass characterization, cited feedstock catalogue, import, dashboard shell |
| M2 | Pyrolyzer unit with energy closure |
| M3 | Flowsheet engine, PFD editor, stream table, Sankey |
| M4 | Downdraft gasifier: equilibrium → reformer → 1-D zone model (+ scale-up, pending D-6) |
| M5 | Engineering calculation engine: mass, element and energy balances on actual model outputs; stream mixing and enthalpy (redefined by the team 2026-11-29, D-15). Visualization engine and multi-run comparison: milestone to be assigned (D-15) |
| M6 | Digital Twin v1 |
| M7 | AI models and physics-based anomaly checks (dataset curation runs in parallel from M1) |
| M8 | Optimization |
| M9 | Reports |
| M10 | Extensions: updraft, transient + twin v2, ML anomaly detection, fluidized bed |

Every engineering milestone (M1–M4, M7, M8) opens with an MSD for team approval.

---

## 12. Dependencies (checked 2026-11-28)

Python (backend containers on Python 3.12, decision D-1): numpy 2.5, scipy 1.18, pandas, pint 0.26, cantera 3.2.0 (pending spike), fastapi 0.165, sqlalchemy 2.1 + alembic, psycopg 3, rq 3.0 + Redis, scikit-learn 1.9, xgboost 3.4, shap 0.54, pymoo 0.6, weasyprint, pytest, hypothesis, httpx, ruff.

Frontend: React 19.3.x (pinned: @react-three/fiber 9.8 requires React < 19.4), TypeScript 5.x (pinned: openapi-typescript requires ^5, decision D-2), Vite 8, Tailwind 4, three 0.187, @react-three/fiber 9.8, drei 10.7, postprocessing 3.2, ECharts 6.1 + echarts-for-react 3.1, @xyflow/react 13, zustand 5, TanStack Query 5, motion 14, Vitest 5, Playwright 1.65, supabase-js 2.
