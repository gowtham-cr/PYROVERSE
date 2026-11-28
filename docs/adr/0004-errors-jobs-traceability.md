# ADR-0004: Error format, background jobs and code-version traceability

**Status:** Accepted (2026-11-28, M0)

## Context
Long-running work (gasification sweeps, optimization, model training, batch imports) cannot run inside an HTTP request. Users and developers need consistent, debuggable errors. Every stored result must trace to the code that produced it.

## Decision
1. **Errors:** every API error is an RFC 9457 problem (`application/problem+json`) with `title`, `status`, `detail`, `instance`, `request_id` and, for validation failures, `errors[]` with field paths. Physics validation errors use the same shape as request validation. Unhandled exceptions return a generic 500 problem; details go only to the log.
2. **Request ids:** every response carries `X-Request-ID` (an incoming valid id is kept). Log lines include it.
3. **Logging:** structured; JSON lines in deployed environments (`LOG_FORMAT=json`), readable lines locally.
4. **Jobs:** a `jobs` table records kind, params, status (`queued → running → succeeded|failed`), progress, message, result and error. Job kinds are registered with a params schema and handler. The API enqueues to Redis/RQ; the worker executes and records progress. Clients follow progress with server-sent events (`GET /jobs/{id}/events`). If the queue is unreachable, the job is recorded as failed and the API returns 503.
5. **Code version:** runs and jobs store `git describe --always --dirty`; uncommitted code is marked `-dirty`. Containers receive it through the `GIT_SHA` build argument for both API and worker.

## Consequences
Frontend code reads `errors[]` and `request_id` from problem responses. New long-running features register a job kind instead of adding ad-hoc endpoints. Builds should pass `GIT_SHA=$(git describe --always --dirty --abbrev=7)`.
