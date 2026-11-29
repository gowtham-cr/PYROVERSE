# PYROVERSE

**AI-Powered Biomass Gasification & Digital Twin Simulation Platform**
EYICPS#78 — Energy — Scale-up and digital-twin simulation for gas generation and pyrolysis systems. Theme: Agriculture.

## Progress (2026-11-29)

Each engineering model has a [Model Specification Document](docs/methodology/README.md). "Verified" means automated physics/backend/frontend tests plus a browser workflow against the running stack. No model claims experimental validation yet.

| Milestone | Status | What works | Still open |
|---|---|---|---|
| M0 Foundation | Complete | Containers, migrations, API envelope, errors, jobs, dark design system | CI never run on GitHub (no remote) |
| M1 Biomass characterization | Implemented and verified, except import | Basis conversions ([MSD](docs/methodology/biomass-definitional.md)), cited feedstock library ([notes](docs/methodology/biomass-feedstock-library.md)), HHV/LHV ([MSD](docs/methodology/biomass-heating-value.md)) | CSV/Excel import; records for wood chips, groundnut shell, corn stalks |
| M2 Pyrolysis | v1 implemented and verified | Verified primary kinetics, mass and energy balance ([MSD](docs/methodology/pyrolysis-unit.md)) | Validation dataset; secondary tar cracking; >450 °C kinetics |
| M3 Process configuration | v1 implemented and verified | Template routes A–D linking M1, M2 and M4; stream table; mass and energy Sankey; unit and flowsheet balance checks ([MSD](docs/methodology/process-flowsheet.md)) | Free-form routing, recycles, condenser/combustor/reformer/heat recovery; char composition model (route C needs measured char data) |
| M4 Gasification | Equilibrium baseline implemented and verified | 0-D Gibbs equilibrium, 600–1200 °C ([MSD](docs/methodology/gasification-equilibrium.md)) | 1-D zone model, reformer, scale-up; experimental validation |
| M5–M10 | Not started | Interface shells only | — |

- Architecture: [docs/architecture.md](docs/architecture.md)
- Decisions (approved and open): [docs/decisions.md](docs/decisions.md)
- Cantera evaluation: [spikes/cantera/README.md](spikes/cantera/README.md)

## Repository layout

| Path | Contents |
|---|---|
| `packages/pyroverse_sim` | Physics library (no web/DB/ML imports) |
| `packages/pyroverse_ml`, `packages/pyroverse_opt` | ML and optimization (M7, M8) |
| `backend/` | FastAPI app, Alembic migrations, RQ worker |
| `frontend/` | React + TypeScript + Vite, dark design system |
| `docs/` | Architecture, ADRs, MSDs, validation reports |
| `spikes/` | Time-boxed technical investigations |
| `infra/` | Dockerfiles |

## Running locally

Requirements: Docker Desktop, Node 24, Python 3.12.

Backend stack (API on :8000, Postgres, Redis, worker). On start the API applies migrations and seeds reference data. Pass the code version so stored runs are traceable:

```powershell
$env:GIT_SHA = git describe --always --dirty --abbrev=7; docker compose up -d --build
```

Frontend (http://localhost:5173, proxies `/api` to :8000):

```powershell
npm --prefix frontend install
```

```powershell
npm --prefix frontend run dev
```

## Tests

Python (native venv):

```powershell
py -3.12 -m venv .venv
```

```powershell
.\.venv\Scripts\python.exe -m pip install -e "packages/pyroverse_sim[test,thermo]" -e "packages/pyroverse_ml[test]" -e "packages/pyroverse_opt[test]" -e "backend[test,dev]"
```

```powershell
.\.venv\Scripts\python.exe -m pytest packages/pyroverse_sim; Push-Location backend; ..\.venv\Scripts\python.exe -m pytest; Pop-Location
```

Frontend:

```powershell
npm --prefix frontend test
```

After changing API schemas, regenerate the OpenAPI file and frontend types (CI checks both):

```powershell
Push-Location backend; ..\.venv\Scripts\python.exe scripts/export_openapi.py; Pop-Location; npm --prefix frontend run gen:api
```

## Configuration
All settings are environment variables; see [.env.example](.env.example). `ENVIRONMENT=production` refuses to start with local defaults.

## Using Supabase instead of local Postgres
See [docs/deployment/supabase.md](docs/deployment/supabase.md). Check any database with `python scripts/check_db.py` from `backend/`.

## API conventions
Errors are RFC 9457 problem details with a request id; long-running work uses background jobs with live progress. See [ADR-0004](docs/adr/0004-errors-jobs-traceability.md).
