# PYROVERSE

**AI-Powered Biomass Gasification & Digital Twin Simulation Platform**
EYICPS#78 — Energy — Scale-up and digital-twin simulation for gas generation and pyrolysis systems. Theme: Agriculture.

Status: **Milestone 0 complete, M1 started.** Implemented: biomass characterization (definitional basis conversions, [MSD](docs/methodology/biomass-definitional.md)) with saved runs, analytics, comparison, reports and an interactive conceptual 3D reactor. Pyrolysis and gasification models are not implemented yet; each starts with an approved [Model Specification Document](docs/methodology/README.md).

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
