# PYROVERSE

**AI-Powered Biomass Pyrolysis, Gasification and Digital Twin Simulation Platform**

EYICPS#78 — Energy — Scale-up and digital-twin simulation for gas generation and pyrolysis systems. Theme: Agriculture.

> **Status: active development.** Milestones M0–M7 are implemented and verified within the limits stated below. M8 (optimization) is implemented, but the team has **not accepted** it yet. Some features are partially built or planned. Each feature below is marked **Implemented**, **Partial** or **Planned**. Statuses come from the code and from the recorded audits in [`reports/`](reports/). They are not targets.

---

## Contents

1. [Project overview](#1-project-overview)
2. [Problem statement](#2-problem-statement)
3. [Project objectives](#3-project-objectives)
4. [Key features](#4-key-features)
5. [System architecture](#5-system-architecture)
6. [Technology stack](#6-technology-stack)
7. [Frontend architecture](#7-frontend-architecture)
8. [Backend architecture](#8-backend-architecture)
9. [Database architecture](#9-database-architecture)
10. [Scientific computation components](#10-scientific-computation-components)
11. [Pyrolysis simulation (M2)](#11-pyrolysis-simulation-m2)
12. [Gasification simulation (M4)](#12-gasification-simulation-m4)
13. [Biomass characterization (M1)](#13-biomass-characterization-m1)
14. [Mass and energy balance (M3, M5)](#14-mass-and-energy-balance-m3-m5)
15. [Optimization using NSGA-II (M8)](#15-optimization-using-nsga-ii-m8)
16. [Digital twin visualization (M6)](#16-digital-twin-visualization-m6)
17. [M0–M8 module overview](#17-m0m8-module-overview)
18. [M8 decision: IGD⁺ ≤ r](#18-m8-decision-igd--r)
19. [Docker setup](#19-docker-setup)
20. [Backend setup (native)](#20-backend-setup-native)
21. [Frontend setup](#21-frontend-setup)
22. [Database configuration](#22-database-configuration)
23. [Testing](#23-testing)
24. [API documentation](#24-api-documentation)
25. [Current development status](#25-current-development-status)
26. [Known limitations and pending features](#26-known-limitations-and-pending-features)
27. [Project directory structure](#27-project-directory-structure)
28. [Future development roadmap](#28-future-development-roadmap)

---

## 1. Project overview

PYROVERSE is a full-stack scientific engineering platform for simulating biomass conversion to gas. It covers:

- **Biomass characterization:** proximate and ultimate analysis, basis conversion, heating value.
- **Pyrolysis:** primary kinetics with mass and energy balance.
- **Gasification:** 0-D Gibbs equilibrium.
- **Integrated flowsheets:** template routes that link pyrolysis and gasification.
- **Balance audits:** engineering mass, element and energy audits of every saved run.
- **ML baselines:** heating-value prediction trained on open data.
- **Optimization:** multi-objective NSGA-II over gasifier operating conditions.
- **3D digital twin:** the plant drawn from stored simulation results.

The platform has a React/TypeScript frontend and a FastAPI backend. Simulation runs are stored in PostgreSQL. Long-running work goes to a Redis/RQ background worker. Physics, ML and optimization live in three standalone Python packages, which make no web or database imports.

Every stored run records:

- its inputs,
- the model version,
- the git hash of the code that produced it.

A read-only audit script re-solves stored runs to check that they still reproduce.

## 2. Problem statement

Designing and scaling biomass pyrolysis and gasification systems needs feedstock data, reactor models and plant-level balances to work together. In practice they are spread across spreadsheets, single-purpose scripts and closed simulators. It is hard to trace:

- which inputs and model versions produced a result,
- whether mass and energy balances close,
- where a model is used outside the range it was validated for.

Machine-learning predictions are often mixed with physics results without saying so.

## 3. Project objectives

- Characterize biomass feedstocks from measured analyses, with explicit bases (ar, db, daf) and closure checks.
- Simulate pyrolysis and gasification with verified models whose range of validity is stated and enforced.
- Link unit models into process flowsheets with stream hand-over and plant-level balance checks.
- Audit every saved run for mass, element and energy closure.
- Provide ML baselines trained only on traceable open data. Keep them strictly separate from physics results and label them as such.
- Explore operating trade-offs with multi-objective optimization. Verify every candidate against the physics models.
- Visualize stored results in a 3D digital twin that displays computed values only and never generates physics itself.
- Keep every result reproducible and traceable (inputs, model version, code hash, data provenance).

## 4. Key features

| Feature | Status | Notes |
|---|---|---|
| Biomass characterization: basis conversion, O by difference, atomic ratios, closure checks | **Implemented** | M1 |
| Measured and correlation HHV/LHV | **Implemented** | Correlation range enforced; no extrapolation |
| Cited feedstock library | **Implemented** | 5 verified records (`data/seeds/feedstocks.json`) |
| File import (CSV, `.xlsx`, `.xls`) with preview, column mapping, unit and duplicate checks | **Implemented** | Up to 50,000 rows / 15 MiB per file |
| Automatic Excel column mapping, header repair and multi-sheet reading | **Partial** | Implemented. Final verification on more real datasets is pending |
| Large-dataset batch processing | **Partial** | Row accounting is in place. The workflow simulates at most 25 feedstocks by default (the rest are deferred) |
| Pyrolysis: primary kinetics, mass and energy balance | **Implemented** | M2. Verified, not yet validated against independent experiments |
| Gasification: 0-D Gibbs equilibrium, 600–1200 °C | **Implemented** | M4. Compared against one experimental study |
| Integrated flowsheet routes A–D | **Implemented** | M3. Template routes; no free-form routing or recycles |
| Engineering calculation engine: balance audits, gas operations, anomaly checks | **Implemented** | M5 |
| 3D digital twin of stored runs: what-if, sensitivity, comparison | **Implemented** | M6. Simulation-driven virtual twin; no live telemetry |
| ML HHV prediction (ultimate and proximate baselines) | **Implemented** | M7 |
| ML for gasification and pyrolysis | **Planned** | Blocked: needs ≥ 3 independent open studies (D-ML-8) |
| NSGA-II multi-objective optimization with physics verification | **Implemented, not accepted** | M8. See §18 |
| Automated workflow: one upload runs M1–M8 with a unified dashboard | **Partial** | Implemented and run end to end on real files. Report validation is pending |
| Measured syngas time-series checks | **Partial** | Data checks only; nothing is simulated from time series |
| PDF / Excel / CSV exports for runs and workflows | **Partial** | Implemented. Content validation is pending |
| Student / Researcher / Engineer workspaces | **Partial** | Frontend setting that highlights modules; final workspace improvements pending |
| Authentication and multi-user projects | **Planned** | The role picker is not authentication (D-8 open) |
| Supabase / cloud deployment | **Partial** | Configuration prepared and tested locally ([`hosting.md`](docs/deployment/hosting.md), [`supabase.md`](docs/deployment/supabase.md)); not deployed |

## 5. System architecture

```
┌──────────────────────────── Frontend (React + TypeScript + Vite) ──────────────────────────┐
│ Dashboard │ Workflow │ Biomass │ Process │ Pyrolysis │ Gasification │ Calculations │ Twin  │
│ Analytics │ Scenarios (M8) │ AI models │ Research validation │ Reports │ Run history      │
│        state: TanStack Query (server data) + Zustand (UI, user mode, playback)             │
└──────────────────────────────────────────┬─────────────────────────────────────────────────┘
                                           │ REST /api/v1 (+ SSE job progress), OpenAPI-typed client
┌──────────────────────────────────────────▼─────────────────────────────────────────────────┐
│ API layer (FastAPI): validation, RFC 9457 errors, job submission — no science here         │
├────────────────────────────────────────────────────────────────────────────────────────────┤
│ Service layer: orchestration, persistence, imports, workflows, exports                      │
├───────────────────┬───────────────────┬─────────────────────┬──────────────────────────────┤
│ pyroverse_sim     │ pyroverse_ml      │ pyroverse_opt       │ Background worker (RQ)       │
│ physics + flowsht │ datasets, models  │ NSGA-II, Pareto,    │ optimization studies,        │
│ (NumPy/SciPy/     │ (scikit-learn)    │ verification        │ workflows, long jobs         │
│  Cantera)         │                   │ (pymoo)             │                              │
└───────────────────┴───────────────────┴─────────────────────┴──────────────────────────────┘
                     │                                                   │
              PostgreSQL 17 (runs, jobs, studies, workflows)       Redis 7 (job queue)
```

More detail: [`docs/architecture.md`](docs/architecture.md) and the ADRs in [`docs/adr/`](docs/adr/). The architecture document also describes planned parts (for example a report engine and user/project tables). §9 lists the tables that exist today.

## 6. Technology stack

| Layer | Technologies (as used in the code) |
|---|---|
| Frontend | React 19, TypeScript 5.9, Vite 8, Tailwind CSS 4, Three.js, React Three Fiber, drei, ECharts, TanStack Query, Zustand, React Router, Vitest + Testing Library |
| Backend | Python 3.12, FastAPI, Pydantic v2, pydantic-settings, SQLAlchemy 2.1, Alembic, psycopg 3, openpyxl, xlrd, Uvicorn |
| Jobs | Redis 7, RQ worker |
| Database | PostgreSQL 17 (local container; Supabase-compatible) |
| Scientific computing | NumPy, SciPy, Cantera (thermodynamics, optional `thermo` extra), scikit-learn (M7), pymoo 0.6.2 NSGA-II (M8) |
| Infrastructure | Docker, Docker Compose, GitHub Actions CI |
| Tooling | Ruff, pytest, Hypothesis, openapi-typescript |

Pandas is **not** a dependency. Tabular imports use openpyxl and xlrd directly.

## 7. Frontend architecture

- **Location:** `frontend/` (Vite + React + TypeScript), dark engineering design system ([`docs/design/`](docs/design/)).
- **Feature modules:** `frontend/src/features/` holds one folder per module: `dashboard`, `workflow`, `biomass`, `process`, `pyrolysis`, `gasification`, `calc`, `twin`, `analytics`, `scenarios`, `ai`, `research`, `reports`, `history`, `jobs`, `auth` (role picker only).
- **Module registry:** `frontend/src/app/modules.ts` defines navigation, milestone and status for each module.
- **API client:** `frontend/src/api/schema.d.ts` is generated from `backend/openapi.json` (`npm run gen:api`), so frontend and backend contracts cannot drift. CI checks this.
- **State:** TanStack Query for server data; Zustand for UI state, user mode and playback.
- **3D:** React Three Fiber scenes in `features/twin/` (plant model, equipment, lines) and `features/process/`.
- **Charts:** ECharts.

## 8. Backend architecture

- **Location:** `backend/app/`, a layered FastAPI application:
  - `api/v1/`: thin routers (health, feedstocks, references, biomass, pyrolysis, gasification, flowsheets, calc, twin, ml, optimize, workflows, validation, exports, runs, jobs).
  - `schemas/`: Pydantic request and response models.
  - `services/`: orchestration and persistence (imports, workflows, exports, optimization, validation).
  - `db/models/`: SQLAlchemy models; `migrations/` holds Alembic.
  - `jobs/` and `workers/`: job registry, runner and RQ worker (`python -m app.workers.worker`).
  - `core/`: configuration, errors and logging.
- **Errors:** RFC 9457 problem details with a request id ([ADR-0004](docs/adr/0004-errors-jobs-traceability.md)).
- **Long-running work:** background jobs with live progress over SSE.
- **Configuration:** environment variables only ([`.env.example`](.env.example)). `ENVIRONMENT=production` refuses to start with local defaults.

## 9. Database architecture

PostgreSQL. The schema is owned by SQLAlchemy models and Alembic migrations, so it stays portable between local Postgres and Supabase.

| Migration | Tables |
|---|---|
| `0001_references` | `references` |
| `0002_simulation_runs` | `simulation_runs` (inputs and outputs as JSONB, model version, code hash) |
| `0003_jobs` | `jobs` |
| `0004_optimization` | `optimization_studies`, `optimization_candidates` |
| `0005_workflows` | `workflow_runs` |

On start, the API container applies migrations (`alembic upgrade head`) and seeds reference data (`scripts/seed.py`, idempotent). Simulation history lives in the local Docker volume `pgdata`. **It is not part of this repository.**

## 10. Scientific computation components

| Package | Contents |
|---|---|
| `packages/pyroverse_sim` | `biomass/` (characterization, heating value) · `pyrolysis/` (kinetics, thermo, unit) · `gasification/` (Gibbs equilibrium) · `flowsheet/` (route engine) · `calc/` (balances, operations, properties, streams, anomaly checks) · `core/` (quantities) |
| `packages/pyroverse_ml` | Curated open datasets (`hhv_ultimate_v1`, `hhv_proximate_v1`) with licences and SHA-256, HHV models, evaluation, registry |
| `packages/pyroverse_opt` | Problem definitions, evaluation, NSGA-II search, Pareto utilities, verification |
| `spikes/cantera` | Cantera thermodynamics check against NIST-JANAF |

Each model has a Model Specification Document (MSD) in [`docs/methodology/`](docs/methodology/README.md). Verification evidence is in [`reports/`](reports/). Independent experimental comparisons are in [`docs/validation/`](docs/validation/README.md). Datasets are listed in [`docs/data-registry.md`](docs/data-registry.md) (`data/registry.json`).

## 11. Pyrolysis simulation (M2)

- Primary kinetics from Thurner, Mann & Beck (1980), verified against the source report. The BDF solution is checked against the exact isothermal solution.
- Mass balance. Energy balance when product data are entered.
- Refuses temperatures above 450 °C, outside the kinetics' range (D-PY-2).
- "Liquid" is the kinetic tar (primary condensable volatiles), not measured bio-oil.
- **Status:** verified, **not validated** against independent experiments (D-PY-5 open).
- **Limitations:** char yield does not depend on composition; no secondary tar cracking (D-PY-3).
- MSD: [`docs/methodology/pyrolysis-unit.md`](docs/methodology/pyrolysis-unit.md).

## 12. Gasification simulation (M4)

- 0-D Gibbs equilibrium, 600–1200 °C, verified against JANAF and Cantera.
- Compared against 30 experimental runs from **one** study: Gil et al. (2022), Zenodo 7358117, CC BY 4.0, with zero calibration.
- As expected for an equilibrium model, H₂ is over-predicted and CH₄ under-predicted. The report says so; the model is not presented as a calibrated predictor.
- MSD: [`docs/methodology/gasification-equilibrium.md`](docs/methodology/gasification-equilibrium.md). Validation: [`docs/validation/m4-gasification-equilibrium.md`](docs/validation/m4-gasification-equilibrium.md).

## 13. Biomass characterization (M1)

- Proximate and ultimate analysis on as-received, dry and dry ash-free bases (ASTM D3180 conversions).
- O by difference, atomic ratios, closure checks: the closure sum is reported, never adjusted.
- Measured HHV, or an opt-in correlation estimate (Channiwala & Parikh 2002) only inside the correlation's published range. LHV is derived from HHV.
- Cited feedstock library and saved runs with provenance.
- File import with preview, mapping, unit and duplicate checks.
- MSDs:
  - [`biomass-definitional.md`](docs/methodology/biomass-definitional.md)
  - [`biomass-heating-value.md`](docs/methodology/biomass-heating-value.md)
  - [`biomass-feedstock-library.md`](docs/methodology/biomass-feedstock-library.md)

## 14. Mass and energy balance (M3, M5)

- **M3 flowsheet:** template routes A–D link M1, M2 and M4. Each route produces a stream table, mass and energy Sankey diagrams, and unit and flowsheet balance checks. Route C needs measured char data. MSD: [`process-flowsheet.md`](docs/methodology/process-flowsheet.md).
- **M5 engineering calculation engine:**
  - Balance audit of saved M2/M3/M4 runs: C, H, O, N, S and ash; unit and overall closure.
  - Gas mixing, heating and cooling, with an IAPWS dew-point guard.
  - Physics-based anomaly checks (`POST /api/v1/calc/anomaly`).
  - MSD: [`engineering-calculation-engine.md`](docs/methodology/engineering-calculation-engine.md).

## 15. Optimization using NSGA-II (M8)

- **Search:** NSGA-II ask-and-tell search (`pymoo 0.6.2`) over objective set G1. The objectives are cold gas efficiency and external heat Q⁺, for air and oxygen gasification.
- **Verification:** every candidate is re-evaluated by two calls (M4, M3 route A and an M5 audit). A 2D reference grid check and a hypervolume history follow, and interpretation flags are set.
- **Storage and API:** migration `0004` adds the study tables. 7 API endpoints (`/api/v1/optimize/...`) are available. A verified candidate can be saved as a normal run.
- **UI:** the Optimization section of Scenario comparison.
- MSD: [`docs/methodology/optimization.md`](docs/methodology/optimization.md).

## 16. Digital twin visualization (M6)

- 3D plant scene (React Three Fiber) driven solely by stored simulation outputs from `/api/v1/twin/{run_id}`:
  - units drawn at computed temperatures,
  - particle density taken from computed flows,
  - M2 playback,
  - inspector with M5 closure.
- Unsaved what-if states, sensitivity sweeps, state comparison and single-state G1 objectives.
- This is a **simulation-driven virtual twin**. It has no live sensor link and no spatial (1-D zone) fields yet.
- MSD: [`docs/methodology/digital-twin.md`](docs/methodology/digital-twin.md).

## 17. M0–M8 module overview

"Verified" means automated physics, backend and frontend tests pass against the codebase. "Validated" means compared against independent experimental data. Full audit: [`reports/2026-12-08_m0-m8_audit.md`](reports/2026-12-08_m0-m8_audit.md).

| Milestone | Status | What works | Still open |
|---|---|---|---|
| M0 Foundation | Complete for local use | Containers, migrations `0001`–`0005`, API envelope, RFC 9457 errors, jobs, dark design system | First CI run on GitHub; Supabase connection (D-3/A-4); authentication (D-8) |
| M1 Biomass characterization | Implemented and verified | Basis conversions, cited library, HHV/LHV, CSV/`.xlsx`/`.xls` import, provenance, links to M2–M4 | Cited records for wood chips, groundnut shell, corn stalks; final verification of automatic Excel mapping |
| M2 Pyrolysis | v1 implemented and verified | Verified primary kinetics, mass and energy balance | Independent validation dataset; secondary tar cracking; > 450 °C kinetics |
| M3 Process configuration | v1 implemented and verified | Template routes A–D, stream table, Sankey, balance checks | Free-form routing, recycles, condenser/combustor/reformer; char composition model |
| M4 Gasification | Implemented, verified, compared with one experimental study | 0-D Gibbs equilibrium 600–1200 °C; 30-run comparison vs Gil et al. (2022) | 1-D zone kinetic model; reformer; scale-up; second independent study |
| M5 Engineering calculations | v1 implemented and verified | Balance audits, gas operations with dew-point guard, anomaly checks | Condensation (tar, water); C₂/C₃ hydrocarbons in operations |
| M6 Digital Twin | v1 implemented and verified | 3D plant from stored outputs, what-if, sensitivity, comparison | Spatial fields (1-D zone model), scale-up geometry (D-6), live telemetry |
| M7 AI models | HHV baselines implemented and verified | `hhv_ultimate_v1` (720 rows / 579 groups) and `hhv_proximate_v1` (574 rows / 463 groups); grouped validation, held-out test, 90 % conformal intervals, provenance | Gasification and pyrolysis ML: needs ≥ 3 independent open studies (D-ML-8) |
| M8 Optimization | Implemented; **not accepted** | NSGA-II, physics verification, Pareto fronts, save-as-run, UI; §16 items 5–6 pass under IGD⁺ ≤ r | Step 4–7 decisions in MSD §24 unapproved; deployment-host time-budget measurement (D-OP-13) |
| M9–M10 | Partial | Per-run and workflow reports (PDF/Excel/CSV), run history | Report validation; extended analytics (D-15) |

The recorded held-out test results for M7 are in [`docs/methodology/ml-baseline.md`](docs/methodology/ml-baseline.md).

## 18. M8 decision: IGD⁺ ≤ r

On 2026-12-08 the team amended the M8 acceptance rule Q7(b) for MSD §16 items 5 and 6 (analytic benchmarks and the physics cross-check). The rule was **IGD ≤ r**. It is now **IGD⁺ ≤ r** (Ishibuchi et al. 2015), with the same reference front, scaling and resolution r. Plain IGD is kept as a diagnostic.

- **Why:** under plain IGD, a better search scored worse. Most of the IGD for oxygen came from grid points that the search strictly dominates, on the carbon-boundary ridge.
- **Recorded result under the amended rule:** both analytic benchmarks and both air and oxygen cross-checks pass. Values are in MSD §21.3.
- **What this does not mean:** M8 is **not accepted** overall. The step 4–7 decisions in MSD §24 (D-OP-2, -7b, -10, -11, -12, -15, -16, -17, -18, -21) still await team approval.
- **Records:**
  - [`docs/decisions.md`](docs/decisions.md) (D-19)
  - [`docs/methodology/optimization.md`](docs/methodology/optimization.md) §16, §21.3, §24
  - [`reports/2026-12-08_m0-m8_audit.md`](reports/2026-12-08_m0-m8_audit.md)

## 19. Docker setup

Requirements: Docker Desktop (Linux containers).

The Docker stack runs four services:

| Service | Image or command | Port |
|---|---|---|
| `db` | PostgreSQL 17 | 5432 |
| `redis` | Redis 7 | 6379 |
| `api` | FastAPI | 8000 |
| `worker` | RQ worker | — |

Pass the code version so stored runs are traceable:

```powershell
$env:GIT_SHA = git describe --always --dirty --abbrev=7; docker compose up -d --build
```

On start, the API applies migrations and seeds reference data. The database is kept in the named volume `pgdata`. **Do not run `docker compose down -v`**: that deletes the volume and all stored runs.

The compose file uses local development credentials only. Never reuse them in a deployed environment.

## 20. Backend setup (native)

Requirements: Python 3.12.

```powershell
py -3.12 -m venv .venv
```

```powershell
.\.venv\Scripts\python.exe -m pip install -e "packages/pyroverse_sim[test,thermo]" -e "packages/pyroverse_ml[test]" -e "packages/pyroverse_opt[test,optim]" -e "backend[test,dev]"
```

Copy `.env.example` to `.env` and adjust it. Never commit `.env`. With Postgres and Redis running (for example `docker compose up -d db redis`), start the API from `backend/`:

```powershell
Push-Location backend; ..\.venv\Scripts\python.exe -m alembic upgrade head; ..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000; Pop-Location
```

## 21. Frontend setup

Requirements: Node 24.

```powershell
npm --prefix frontend install
```

```powershell
npm --prefix frontend run dev
```

The app runs at http://localhost:5173 and proxies `/api` to http://localhost:8000.

## 22. Database configuration

All settings are environment variables; see [`.env.example`](.env.example):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Defaults to the local container (`postgresql+psycopg://…@localhost:5432/pyroverse`) |
| `DB_DISABLE_PREPARED_STATEMENTS` | Set to `true` when using Supabase's transaction pooler |
| `DB_CONNECT_TIMEOUT_S` | Connection timeout |
| `REDIS_URL` | Job queue |
| `JOB_TIMEOUT_S` | Job timeout |

To use Supabase instead of local Postgres, see [`docs/deployment/supabase.md`](docs/deployment/supabase.md).

To check any database, run this from `backend/`:

```powershell
python scripts/check_db.py
```

## 23. Testing

Python suites. Run each suite on its own: running them all in parallel has exhausted memory on an 8 GB machine.

```powershell
.\.venv\Scripts\python.exe -m pytest packages/pyroverse_sim
```

```powershell
.\.venv\Scripts\python.exe -m pytest packages/pyroverse_ml packages/pyroverse_opt
```

```powershell
Push-Location backend; ..\.venv\Scripts\python.exe -m pytest; Pop-Location
```

The M8 physics cross-check in `pyroverse_opt` is time-budgeted and load-sensitive. Run it on a quiet machine or in CI.

Check that every stored run still reproduces with the current code. The script is read-only and exits 1 on any difference:

```powershell
Push-Location backend; ..\.venv\Scripts\python.exe scripts/audit_runs.py; Pop-Location
```

Frontend:

```powershell
npm --prefix frontend run typecheck
```

```powershell
npm --prefix frontend test
```

After changing API schemas, regenerate the OpenAPI file and the frontend types. CI checks both:

```powershell
Push-Location backend; ..\.venv\Scripts\python.exe scripts/export_openapi.py; Pop-Location; npm --prefix frontend run gen:api
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push and pull request:

- lint,
- all Python suites,
- migration up/down checks,
- seed idempotence,
- the OpenAPI and TypeScript drift checks,
- the Cantera spike,
- frontend type check, tests and build.

The last recorded local results (2026-12-08, each suite run alone) are in [`reports/2026-12-08_m0-m8_audit.md`](reports/2026-12-08_m0-m8_audit.md). Code added after that date has its own tests, listed in [`reports/2026-12-09_real-data-workflow.md`](reports/2026-12-09_real-data-workflow.md).

## 24. API documentation

With the API running:

- Swagger UI: http://localhost:8000/docs
- ReDoc: http://localhost:8000/redoc
- OpenAPI schema: http://localhost:8000/openapi.json. A committed copy is at [`backend/openapi.json`](backend/openapi.json).

All endpoints are under `/api/v1`:

| Area | Examples |
|---|---|
| Health and runs | `GET /health`, `GET /overview`, `GET /runs`, `GET /runs/{id}` |
| Biomass | `POST /biomass/characterize`, `POST /biomass/import/preview`, `/parse`, `/batch`, `/auto`, `GET /biomass/import/template.xlsx` |
| Library and validation | `GET /feedstocks`, `GET /references`, `GET /validation/gasification` |
| Models | `POST /pyrolysis/simulate`, `POST /gasification/simulate`, `POST /flowsheets/solve`; save runs with `POST /runs/{biomass,pyrolysis,gasification,flowsheet}` |
| Calculations | `POST /calc/audit`, `POST /calc/operations`, `POST /calc/anomaly` |
| Digital twin | `GET /twin/{run_id}`, `POST /twin/what-if`, `/sensitivity`, `/objectives` |
| ML | `GET /ml/datasets`, `GET /ml/models`, `POST /ml/hhv/predict`, `POST /ml/hhv-proximate/predict` |
| Optimization | `GET /optimize/catalog`, `POST/GET /optimize/studies`, candidates, save candidate as run, cancel |
| Workflows and exports | `POST/GET /workflows`, retry; `GET /workflows/{id}/export/{pdf,xlsx,csv}`, `GET /runs/{id}/export/{pdf,xlsx,csv}` |
| Jobs | `POST/GET /jobs`, `GET /jobs/{id}/events` (SSE) |

## 25. Current development status

- **M0–M7:** implemented and verified within the limits in §17.
- **M8:** implemented. The cross-check passes under the amended rule (§18). The milestone is not accepted until the MSD §24 decisions are approved.
- **Real-data workflow:** run end to end through the frontend on two real files (2026-12-09):
  - a 34,200-row measured syngas time series,
  - a two-sheet feedstock table.
  
  Results and defects found are in [`reports/2026-12-09_real-data-workflow.md`](reports/2026-12-09_real-data-workflow.md).
- **CI:** GitHub Actions has not run yet. This repository is its first remote.
- **Run history:** stored simulation runs live in the local PostgreSQL volume. A read-only reproduction audit is recorded in the audit report.

## 26. Known limitations and pending features

**Pending work, in progress:**

- **Excel import:** automatic column mapping needs final verification on a wider range of real files.
- **Batch processing:** large datasets need more work. The workflow simulates at most 25 feedstocks by default and defers the rest.
- **Real datasets:** verification on more real datasets.
- **Reports:** validation of PDF/Excel report content.
- **Workspaces:** final improvements to the Student / Researcher / Engineer workspaces.

**Model limitations:**

- **M2:**
  - not validated against independent experiments;
  - char yield does not depend on composition;
  - refuses temperatures above 450 °C;
  - no secondary tar cracking.
- **M3:** template routes only; route C needs measured char data.
- **M4:** equilibrium only, compared against one study; no 1-D zone model, reformer or scale-up.
- **M5:** no condensation; C₂/C₃ hydrocarbons are not in operations.
- **M6:** no spatial fields or live telemetry.
- **M7:** HHV only. Gasification and pyrolysis ML are blocked by data availability.
- **M8:** not accepted (§18). The time budget has not been measured on a deployment host.

**Platform:**

- No authentication; the role picker is not authentication.
- No Supabase or cloud deployment yet; the configuration is ready ([`docs/deployment/hosting.md`](docs/deployment/hosting.md)).

## 27. Project directory structure

```
PYROVERSE/
├── backend/                 FastAPI app
│   ├── app/
│   │   ├── api/v1/          REST routers
│   │   ├── core/            config, errors, logging
│   │   ├── db/models/       SQLAlchemy models
│   │   ├── jobs/            job registry and runner
│   │   ├── schemas/         Pydantic models
│   │   ├── services/        orchestration, imports, workflows, exports
│   │   └── workers/         RQ worker
│   ├── migrations/          Alembic (0001–0005)
│   ├── scripts/             seed, check_db, audit_runs, export_openapi
│   ├── tests/               backend and M0–M8 acceptance tests
│   └── openapi.json         committed API schema
├── frontend/                React + TypeScript + Vite
│   └── src/                 app shell, api client, components, features/, stores, theme
├── packages/
│   ├── pyroverse_sim/       physics library (no web, DB or ML imports)
│   ├── pyroverse_ml/        ML datasets and models (M7)
│   └── pyroverse_opt/       NSGA-II optimization and verification (M8)
├── data/                    seeds, dataset registry, validation datasets (with licences)
├── docs/                    architecture, ADRs, MSDs, validation, decisions, design
├── reports/                 verification evidence and audit reports
├── spikes/cantera/          Cantera vs NIST-JANAF investigation
├── infra/                   backend Dockerfile
├── .github/workflows/       CI
├── docker-compose.yml       local stack: db, redis, api, worker
└── .env.example             configuration template (no real credentials)
```

## 28. Future development roadmap

The near-term items come from the open items above. The later items come from the decision log ([`docs/decisions.md`](docs/decisions.md)) and the MSDs.

1. **Near term:**
   - finish automatic Excel column mapping and its verification;
   - large-dataset batch processing;
   - real-dataset verification;
   - report validation;
   - workspace improvements.
2. **M8 acceptance:** team approval of the MSD §24 decisions; time-budget measurement on a deployment host.
3. **CI and deployment:** first green CI run on GitHub; Supabase connection; authentication (D-8).
4. **Model extensions:**
   - independent validation for M2 (D-PY-5);
   - secondary tar cracking;
   - 1-D zone gasifier model;
   - reformer and condensation units;
   - scale-up geometry (D-6).
5. **AI:** gasification and pyrolysis ML once ≥ 3 independent open studies are available (D-ML-8).
6. **Digital twin v2:** spatial fields from zone models; a data-ingestion link toward a coupled twin.
7. **Analytics:** multi-run gasification comparison and an extended visualization engine (D-15).

---

Further reading:

- [Architecture](docs/architecture.md)
- [Decisions](docs/decisions.md)
- [Methodology (MSDs)](docs/methodology/README.md)
- [Validation](docs/validation/README.md)
- [Data registry](docs/data-registry.md)
- [Cantera spike](spikes/cantera/README.md)
