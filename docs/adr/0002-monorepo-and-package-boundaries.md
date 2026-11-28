# ADR-0002: Monorepo with separate physics, ML and optimization packages

**Status:** Accepted (2026-11-28)

## Context
The SRS requires modular, testable models and a strict separation between engineering calculations and ML predictions.

## Decision
- One repository containing `backend/`, `frontend/` and `packages/`.
- `pyroverse_sim` (physics), `pyroverse_ml` and `pyroverse_opt` are independent Python packages. `pyroverse_sim` must not import web, database or ML code.
- The backend depends on the packages; the packages never depend on the backend.
- The frontend's API types are generated from the backend's OpenAPI schema.

## Consequences
Physics can be tested and used from notebooks without the web stack. Cross-cutting changes land in one commit. The import boundary is checked by a test.
