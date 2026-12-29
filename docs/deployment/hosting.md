# Hosting PYROVERSE

One public service (`web`) serves the frontend and forwards `/api` to the API. The API, worker, database and queue are private.

```
browser ──HTTPS──> web (Caddy: password, frontend) ──> API ──> PostgreSQL 17
                                                        └──> Redis ──> worker ──> PostgreSQL 17
```

**One shared password protects the whole site.** PYROVERSE has no accounts (decision D-8), so everyone with the password can see and change everything. The `web` image refuses to start without a password of at least 12 characters. Do not expose the API in any other way.

There are two ways to run it. Both use the same images.

## Option A: Render

`render.yaml` in the repository root describes all five services and contains no secrets.

1. Sign in at <https://dashboard.render.com> with the GitHub account that owns the repository, and add a payment method.
2. Choose **New > Blueprint**, select the `PYROVERSE` repository and the branch to deploy.
3. Check the list of services and the price that Render shows, then apply. The first build takes several minutes.
4. Open the `pyroverse` service, then **Environment**, and read the generated `SITE_PASSWORD`. The user name is `pyroverse`.
5. Open the service's `onrender.com` address and sign in.

### Cost

Prices from Render's pricing page on 2026-12-29, before storage, bandwidth, build minutes and tax. Check the current ones before applying.

| Service | Plan | USD per month |
|---|---|---|
| `pyroverse` (web) | 512 MB | 7 |
| `pyroverse-api` | 2 GB | 25 |
| `pyroverse-worker` | 2 GB | 25 |
| `pyroverse-queue` | 256 MB | 10 |
| `pyroverse-db` | 256 MB | 6 |
| **Total** | | **73** |

The API and the worker each reached about 450 MB in tests, so the 512 MB plan risks out-of-memory failures. The free plans are not used because the free database is deleted after its 30-day limit and grace period, and the free queue loses its jobs when it restarts.

To use Supabase for the database, follow [supabase.md](supabase.md), remove the `databases` section and set `DATABASE_URL` on the API and the worker with `sync: false`, so Render asks for it.

### Updates

Automatic deploys are off. Deploy by hand from the dashboard, **API first**, because it applies the database migrations when it starts. Deploy while no job is running: a running job gets at most five minutes to finish. To deploy after CI passes instead, change `autoDeployTrigger` to `checksPass`.

## Option B: your own server

Needs a Linux server with Docker, at least 4 GB of memory, ports 80 and 443 open, and a domain name that points to it.

1. Clone the repository and create `.env.prod` in its root. Git ignores this file.
   ```
   SITE_ADDRESS=pyroverse.example.org
   SITE_PASSWORD=<at least 12 characters>
   POSTGRES_PASSWORD=<letters and digits only>
   ```
   Caddy obtains and renews the HTTPS certificate for `SITE_ADDRESS`. Without `SITE_ADDRESS` the site uses plain HTTP, which sends the password unencrypted: use that only for a test on your own computer.
2. Start it:
   ```bash
   GIT_SHA=$(git rev-parse --short HEAD) docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
   ```

Always pass `--env-file .env.prod`; otherwise Docker reads the development `.env`. Never run `down -v`: it deletes the database.

## Loading an existing database

A new deployment starts with the reference data only. To load a PostgreSQL 17 dump of PYROVERSE:

1. Stop the API and the worker (on Render: **Suspend**).
2. On Render, temporarily allow your own IP address in the database's access control and copy its external connection string.
3. Restore. **This replaces everything in the target database.** It runs in one transaction, so a failure leaves the target unchanged.
   ```bash
   docker run --rm -v "/folder/with/dump:/backup:ro" postgres:17-bookworm pg_restore --clean --if-exists --no-owner --single-transaction -d "<connection string>" /backup/<file>.dump
   ```
4. Remove your IP address again and start the API and the worker.

Before uploading a dump, check that the licences of the datasets it contains allow storing them there.

## Limits

- Only structured data is stored, in PostgreSQL. Uploaded files are read, not kept, so no file storage is needed.
- Take your own backups with `pg_dump` in addition to what the host offers.
- The M8 time budget has not been measured on a deployment host.
