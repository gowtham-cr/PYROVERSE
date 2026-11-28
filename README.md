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

Backend stack (API on :8000, Postgres, Redis, worker):

```powershell
docker compose up -d --build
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

## Using Supabase instead of local Postgres
Create a Supabase project, then set `DATABASE_URL` (in `.env` or the compose environment) to its Postgres connection string and run `alembic upgrade head` from `backend/`. The schema is owned by Alembic, so the same migrations apply to both.
