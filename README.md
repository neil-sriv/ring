# Ring

This is a clone of LetterLoop as a fun side project.

## Set up

Laptop: OrbStack (or Docker), Node 18+, pnpm.

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
uv python install 3.12
uv sync --group dev --group ai
source .venv/bin/activate
cp .env.cloud.example .env
echo "JWT_SIGNING_KEY=$(openssl rand -hex 32)" >> .env
echo "LLM_SERVICE_API_KEY=$(openssl rand -hex 32)" >> .env
echo "VAPID_PRIVATE_KEY=$(openssl rand -hex 32)" >> .env
ring setup requirements
ring doctor
ring compose up
ring db upgrade
ring fe dev
```

`ring setup requirements` installs the `dev` and `ai` groups, frontend
deps, and hooks (skips `pre-commit install` when `core.hooksPath` is
set), creates `ring-network` if it is missing, and writes `localhost.crt`
/ `localhost.key` if they are missing (`chmod 600 certs/node.key` when
that file exists). Re-run is safe. To regenerate certs, delete them and
run `ring setup local-ssl`.

`ring doctor` checks Docker, env **names** (never values), `ring-network`,
and TLS, and prints the exact fix command. Run it after `.env` and before
`ring compose up`. `ring compose up` fails fast if Docker or
`ring-network` is missing.

Leave Genesis directory vars unset for a local letter loop. If
`AUTH_DUAL_WRITE` is on, use **one** Genesis directory client:
`client_secret_basic` (not `private_key_jwt`). Set these **names**
(never paste values into chat or docs):

- `IDENTITY_SERVICE_BASE_URL`
- `GENESIS_AUTHN_TOKEN_URL`
- `GENESIS_DIRECTORY_CLIENT_ID`
- `GENESIS_DIRECTORY_CLIENT_SECRET`
- `GENESIS_DIRECTORY_RESOURCE` (defaults in config)
- `GENESIS_DIRECTORY_SCOPE` (defaults in config)

See `.env.cloud.example` for the same names.

App: http://localhost:5173 · API docs: https://localhost/api/v1/docs

Cloud agent VMs skip this list. Use
`bash .cursor/cloud-start.sh --bootstrap-only` (see
[`.cursor/skills/ring-cloud-dev/SKILL.md`](.cursor/skills/ring-cloud-dev/SKILL.md)).

## Development

### Running the server

```bash
ring compose up
```

API accessible and `localhost/api/v1/docs`

### Running the client

```bash
ring fe dev
```

Accessible at http://localhost:5173 during Vite dev. The dev server proxies
`/api/v1` to the API on port 8001, so `VITE_API_URL` can be left empty in
`.env` (see `.env.cloud.example`). Production builds still use
`VITE_API_URL=https://localhost` to reach nginx.

### Cursor Cloud Agent

Cloud VMs use [`.cursor/environment.json`](.cursor/environment.json): `install`
pulls deps, `start` runs `bash .cursor/cloud-start.sh --bootstrap-only`, and a
`vite` terminal runs the frontend.

```bash
bash .cursor/cloud-start.sh              # bootstrap + Vite (manual)
bash dev_util/cloud-health.sh            # verify stack
```

| | URL |
|---|---|
| App | http://localhost:5173 |
| API docs | http://localhost:8001/api/v1/docs |
| Test login | `test@example.com` / `testpassword123` |

Agent playbook: [`.cursor/skills/ring-cloud-dev/SKILL.md`](.cursor/skills/ring-cloud-dev/SKILL.md).
Copy [`.env.cloud.example`](.env.cloud.example) to `.env` if bootstrap has not
run yet.

To use CockroachDB Cloud data from the local Vite frontend, see
[`.cursor/skills/ring-cloud-prod-db/SKILL.md`](.cursor/skills/ring-cloud-prod-db/SKILL.md)
(`ring cloud prod-db enable`).

### `ring` commands

#### `ring cloud`

Cursor Cloud Agent helpers:

```bash
ring cloud prod-db status
ring cloud prod-db enable --staging --yes
ring cloud prod-db disable
ring cloud prod-db health
```

#### `ring doctor`

Machine preflight. Failures print the exact command to run. Never prints
`.env` values.

```bash
ring doctor
```

#### `ring compose`

Docker Compose wrapper for managing services. By default uses `compose.dev.yml`, use `--profile prod` for production.

```bash
ring compose up      # Start services
ring compose ps      # Check service status
ring compose any     # Run any docker compose command
```

#### `ring db`

Database management commands:

```bash
ring db upgrade     # Run database migrations
ring db generate    # Generate new migration and pin ring/alembic/head
ring db cockroach   # Open CockroachDB SQL shell
ring db alembic     # Run alembic commands directly
```

#### `ring docker`

Docker registry management:

```bash
ring docker push    # Push images to registry
ring docker tag     # Tag images
ring docker tp      # Tag and push
```

#### `ring fe`

Frontend development commands:

```bash
ring fe install     # Install frontend dependencies
ring fe dev         # Start development server
ring fe build       # Build for production
ring fe regen       # Regenerate API client
```

#### `ring run`

Utility commands:

```bash
ring run script --script ring/scripts/parties/backfill_authn_identities.py
ring run shell
```

Script paths are repo-relative (`ring/scripts/...`) and work locally and
with `--profile prod`. Do not pass `--directory .` unless you mean to
override the working directory.

## Deployment

Prod deploys continuously from `dev`. See
[docs/continuous-deploy.md](docs/continuous-deploy.md) for the full path
(workflows, secrets, rollback, safety rules) and
[docs/infrastructure.md](docs/infrastructure.md) for topology.

### Deploy the frontend

Nothing to run: Cloudflare Workers Builds redeploys the frontend on every
push to `dev`, live about a minute later. Watch the **Workers Builds:
ring-frontend** check on the commit.

### Publish API images

Pushes to `dev` that touch backend paths publish `ring-api:latest` and
`ring-api:<sha>` to ECR Public (Actions → **Publish ring-api**). A
successful publish auto-triggers **Deploy ring-api**.

`ring deploy prod` defaults to `ring-llm` (still manual). Day-to-day
`ring-api` publishes via CI; laptop API builds confirm first:

```bash
ring deploy prod -i ring-llm
ring deploy prod -i ring-api -t "$(git rev-parse HEAD)"   # break-glass; confirms
```

### Deploy on the host

Automatic after every successful **Publish ring-api** on `dev`. Manual /
rollback: Actions → **Deploy ring-api** (optional SHA). Freeze auto with
repo variable `DEPLOY_PAUSED=true` (manual dispatch still works).

Or SSH in yourself:

```bash
cd ring
./dev_util/deploy_host.sh <published-sha>  # pin / rollback
# uv run ring deploy host <sha>            # same script
```

That force-checkouts git (compose/nginx), pulls `ring-api:<sha>`, runs
`alembic upgrade head` in a new container, recreates Compose, and checks
`GET /api/v1/version` (`image_build.sha`). Pass a SHA that
`publish_api.yml` actually tagged. Image-only restore:
`./dev_util/deploy_host.sh --skip-git <sha>`.

### See what is live

```bash
ring deploy status
# frontend   d615e40  dev  deployed 3m ago    up to date with origin/dev  via workers_ci
# api        195c464  dev  committed 8h ago   1 commit behind origin/dev  via image_env
```

Frontend and API report themselves at `/version.json` and
`/api/v1/version`; the app shows the same thing under
**Settings → Build**.
