# ADR-0003: Backend services run in Linux containers, including in development

**Status:** Accepted (2026-11-28)

## Context
Checked on 2026-11-28:
- Cantera 3.2.0 Linux wheels are `manylinux_2_28` (need glibc ≥ 2.28; not Alpine/musl).
- RQ workers rely on `fork`, which Windows does not provide.
- WeasyPrint needs Pango/GTK system libraries, which are awkward on Windows.
- The development machine runs Windows 11; production will be Linux.
- Supabase hosts PostgreSQL, Auth and Storage but cannot run the Python backend (Edge Functions run Deno/TypeScript).

## Decision
API, worker and report engine run from a Debian-based `python:3.12-slim-bookworm` image in development (Docker Compose) and production. Local Postgres and Redis containers stand in for Supabase and a managed Redis during development. Pure-Python packages can still be developed and unit-tested natively on Windows in a virtual environment.

## Consequences
Development matches production. A separate container host is needed for the backend (decision D-3).
