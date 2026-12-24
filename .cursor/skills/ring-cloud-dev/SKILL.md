---
name: ring-cloud-dev
description: Bootstrap, health-check, and browser-test Ring in Cursor Cloud Agent VMs. Use when starting compose, Vite, seeding test users, running ring fe regen, or validating the app on the cloud desktop.
---

# Ring Cloud Dev

Playbook for agents working in the **Cursor Cloud Agent VM** on this repo.

## One-command bootstrap

The environment `start` hook runs backend bootstrap; the `vite` terminal starts the
frontend. To run manually:

```bash
bash .cursor/cloud-start.sh --bootstrap-only   # Docker, DB, seed user
bash .cursor/cloud-start.sh --vite-only        # Vite on :5173
# or both:
bash .cursor/cloud-start.sh
```

## Ready state

After bootstrap, grep for `=== Ring cloud ready ===` or run:

```bash
bash dev_util/cloud-health.sh
```

That script checks CockroachDB, API `:8001`, Vite `:5173`, the Vite→API
proxy (`/api/v1/openapi.json` via `:5173`), Nginx TLS API, and a seeded login
POST (`CLOUD_TEST_EMAIL` / `CLOUD_TEST_PASSWORD`, defaults match the seed user).
On login failure it hints `bash dev_util/cloud-seed.sh` and never prints the
bearer token.

When `.ring-cloud-prod-db/mode` is set (cloud-prod-db), the script skips the
local Cockroach check **and** the seeded login check. The local seed user is
not in the cloud DB; the script prints a NOTE and does **not** hint
`cloud-seed.sh` (do not seed against live data). Use
`ring cloud prod-db health` and a real prod/staging account instead.

| Service | URL |
|---------|-----|
| App (Vite) | http://localhost:5173 |
| API (direct) | http://localhost:8001/api/v1/docs |
| API (nginx) | https://localhost/api/v1/docs |
| Version | http://localhost:8001/api/v1/version |

## Test login

Seeded on bootstrap (idempotent via [`dev_util/cloud-seed.sh`](../../../dev_util/cloud-seed.sh)):

- Email: `test@example.com`
- Password: `testpassword123`
- Sample group: `Cloud Seed Group` (override with `CLOUD_SEED_GROUP_NAME`)
- Upcoming cyclic letter on that group (send_at ≈ now + `CLOUD_SEED_LETTER_SEND_IN_DAYS`, default 14)

Re-seed manually: `bash dev_util/cloud-seed.sh`

After seed, Home / Groups / Loops should show content for the test user instead of an empty dashboard.

## API client from browser

Vite proxies `/api/v1` → `http://localhost:8001`. Cloud `.env` uses **empty**
`VITE_API_URL` (see `.env.cloud.example`). Do **not** set
`VITE_API_URL=https://localhost` with HTTP Vite — browsers block mixed content
and login fails (often as `ERR_CERT_AUTHORITY_INVALID` against nginx).

`cloud-start.sh --vite-only` **forces** `VITE_API_URL=""` so Cursor Cloud
secrets (which may inject `https://localhost`) cannot override `.env`. Vite
gives process env priority over `.env` files.

`cloud-start.sh --vite-only` and `ring fe dev` (when `CURSOR_AGENT` is set)
force `VITE_API_URL=""` so Cursor secrets that inject `https://localhost`
cannot override `.env`. They also **force** `SW_DEV=false` (not
`${SW_DEV:-false}`) so injected `SW_DEV=true` secrets cannot re-enable the
PWA service worker in HTTP cloud Vite. `main.tsx` skips `registerSW` in DEV
when `VITE_SW_DEV` is false (mirrored from `SW_DEV` in `vite.config.ts`).

Local OrbStack dev may still use `VITE_API_URL=https://localhost` when hitting
nginx TLS directly (no Vite proxy).

## `ring fe regen`

Requires the API container on `:8001`:

```bash
source .venv/bin/activate
ring fe regen
```

## Raw compose (debugging only)

```bash
source .venv/bin/activate
sudo docker compose -f compose.core.yml -f compose.dev.yml --profile dev up --build --detach
sudo docker compose -f compose.core.yml -f compose.dev.yml --profile dev \
  exec -w /src/ring api alembic upgrade head
```

Vector index (handled by `cloud-start.sh`, run manually if migrations fail):

```bash
sudo docker exec ring-cockroach ./cockroach sql \
  --certs-dir=/root/.cockroach-certs -d ring \
  -e "SET CLUSTER SETTING feature.vector_index.enabled = true;"
```

## `.env`

Gitignored. Created from `.env.cloud.example` on first bootstrap. SSL:
`bash dev_util/ssl.sh`; `chmod 600 certs/node.key`.

## Browser testing

1. Open http://localhost:5173/login
2. Log in with the test account above
3. Expect redirect to the dashboard with sidebar navigation

Nginx at `https://localhost/` serves `react/dist` only (404 for SPA routes
unless built). Use Vite for frontend testing.

## Notebook / WebSocket note

Collaborative notebook HTTP and WebSockets use same-origin `/api/v1` when
`VITE_API_URL` is empty (Vite proxies both, including `ws`). With an explicit
`VITE_API_URL` (OrbStack nginx TLS), the notebook client talks to that origin.

## Prod / staging database (optional)

To exercise the **local Vite frontend** against CockroachDB Cloud data (instead
of Docker Cockroach), see
[ring-cloud-prod-db](../ring-cloud-prod-db/SKILL.md):

```bash
ring cloud prod-db enable --staging --yes
ring cloud prod-db disable
```

Keep `VITE_API_URL` empty so Vite still proxies to the local API.

`cloud-health.sh` skips Cockroach and seeded login in this mode (the seed
user is local-only). Do not run `cloud-seed.sh` against the cloud URI.
