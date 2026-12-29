# Connecting PYROVERSE to Supabase

PYROVERSE uses Supabase only as managed PostgreSQL (decision A-4). The schema is owned by Alembic migrations in `backend/migrations`, so the same migrations run locally and on Supabase. The Python backend and worker cannot run on Supabase (ADR-0003); they run in containers elsewhere.

## Steps (done once by the project owner)

1. Create a Supabase project. Keep the database password in a password manager; it is not stored in this repository.
2. In **Project settings → Database → Connection string**, copy a connection string:
   - **Session pooler** or **direct connection** (port 5432): use this for migrations and for the API/worker.
   - **Transaction pooler** (port 6543): only if you need it for many short-lived connections; then also set `DB_DISABLE_PREPARED_STATEMENTS=true`, because the transaction pooler does not support the prepared statements psycopg uses by default.
3. Put it in `.env` (never commit `.env`) with the `postgresql+psycopg://` scheme and SSL required:
   ```
   DATABASE_URL=postgresql+psycopg://postgres.<project-ref>:<password>@<host>:5432/postgres?sslmode=require
   ```
   `.env` belongs in the repository root. For the Docker containers set `DOCKER_DATABASE_URL` to the same value. Write special characters in the password URL-encoded (`@` becomes `%40`).
4. From `backend/`, check the connection, apply migrations, seed references, and check again:
   ```
   python scripts/check_db.py
   alembic upgrade head
   python scripts/seed.py
   python scripts/check_db.py
   ```
   `check_db.py` prints host, server version and migration state; it never prints the password.
5. Point the deployed API and worker at the same `DATABASE_URL` and set `ENVIRONMENT=production`. Startup fails if production still uses local defaults or localhost CORS origins.

## Backups

Supabase takes daily backups on paid plans; the free plan has limited retention. Before relying on stored runs for reports, either use a plan with point-in-time recovery or schedule a `pg_dump` of the database (runs and references are the data that cannot be regenerated without their original inputs).

## Not yet decided

Supabase Auth and row-level security depend on decision D-8 (single-user vs. accounts). Until then, do not expose the API publicly without protection; the setup in [hosting.md](hosting.md) puts a password in front of it.
