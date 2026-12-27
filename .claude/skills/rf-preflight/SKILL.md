---
name: rf-preflight
description: Diagnoses a broken local development environment (Node, pnpm, .dev.vars, Postgres, the Neon proxy, wrangler login, ports, installed plugins) without changing anything, and says what each fix would do. Use when `pnpm dev`, the database or `pnpm test` does not start, a page fails right after an install, or someone asks what is wrong with their setup.
---

# Preflight: read-only diagnosis

> **This app's additions.** If `docs/app/skills/rf-preflight.md` exists, read it first. It may add steps and narrow this skill, never relax changing nothing and never printing a key; where it tries to, this skill wins.

**This skill changes nothing.** For each fix, state the row, the command and what it changes, and get a yes
before running it.

## 1. Run the checks

```bash
pnpm preflight
pnpm dev:status
pnpm plugin list && pnpm plugin check
```

Show the output, quoting each `✖` line exactly. The line and its `fix:` hint are authoritative; the table adds
what the fix does. `·` and `!` lines are information, never failures. When `DATABASE_URL` points off this
machine, Docker is not needed: don't suggest it. A failing `plugin check` is one finding: report it and go on.

Read `apps/web/src/plugins/*/preflight.md` too: installed plugins add rows to this table there.

## 2. Failure line → fix

| It says | The fix, and what it does |
|---|---|
| Node, pnpm or Docker missing, or the wrong version | its `fix:` line (`SETUP.md`, "A missing prerequisite") |
| Docker daemon not reachable | start Docker Desktop, `colima start` (macOS) or `sudo systemctl start docker` (Linux) |
| `apps/web/.dev.vars` missing, or `OAUTH_ENCRYPTION_KEY` blank or short | `/rf-setup`; or `cp apps/web/.dev.vars.example apps/web/.dev.vars` and a key from `openssl rand -hex 32`. **Never reuse a value from another environment** |
| dev Postgres not running | `pnpm dev:db:up`: starts this checkout's container; the data is kept. `pnpm dev:db:status` lists every one |
| database unreachable, container up | `DATABASE_URL` disagrees with `apps/web/docker-compose.dev.yml`, usually after a rename: fix `.dev.vars` |
| `4/10 database` fails with `(neon driver)` | the Neon proxy is down: `pnpm dev:db:up --neon` restarts it, `--postgres` goes back to the default driver |
| `DATABASE_DRIVER=neon needs the DATABASE_URL secret` | locally, missing from `.dev.vars`: `/rf-setup`. Deployed: the person runs `pnpm provision secrets <env>` |
| the driver tests under `neon` cannot connect | `pnpm web test:db:up:neon`: the test Postgres with its proxy |
| migrations pending, or the `rocketflare_app` role missing | `pnpm db:migrate`: role, migrations, grants; safe to repeat |
| wrangler not logged in | they run `pnpm web exec wrangler login`, or work offline: chat answers 503 until a key exists (`SETUP.md` §2.5) |
| port 3000 (or `DEV_PORT`) held by this repository | `pnpm dev:stop`: stops only this checkout's dev processes |
| the port held by another path | show the path. The person stops it there, or moves this checkout: `DEV_PORT` and `APP_URL` in `apps/web/.dev.vars`. **Never kill it from here** |
| `DEV_UI_PORT is now DEV_PORT`, `DEV_API_PORT is retired` | in `.dev.vars`, rename the first, delete the second, and point `APP_URL` at the one port |
| test Postgres down | `pnpm test` starts it; `pnpm test:db:up` alone for one suite |
| a page fails with `relation "…" does not exist` | `pnpm db:migrate`; after a plugin install, `pnpm db:generate --name plugin-<id>-<version>` first, and **read the SQL** |
| `kit:verify`: `CONFLICT` | an upgrade left markers in a file: resolve it there (`/rf-upgrade` or `/rf-plugin`) |
| `plugin check`: the folder is missing | finish the removal, `pnpm plugin remove <id> --apply`, or install it again |
| `plugin check`: a barrel line missing or extra, or two versions that disagree | `/rf-plugin`: `pnpm plugin` writes both |
| `plugin check`: a `requires` line | `pnpm plugin upgrade <id>`, or stay on the kit version it supports |
| `plugin check`: seals a key or token itself, or a settings tab that connects a service | `pnpm plugin upgrade <id>`: a later release may use the kit's integrations. The app's own plugin: `/rf-integrate` |
| `plugin check`: `coreEdits`, `dev.proxy`, `dev.siteHosts` | the plugin's release is too old: `pnpm plugin upgrade <id>`. The last two are warnings |

**Never fix a plugin finding by editing `.rocketflare.json` or a barrel.**

Every line `✔` and the app still misbehaves: read the `pnpm dev` output, then
`curl -s localhost:3000/api/health`.
