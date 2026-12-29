---
name: rf-setup
description: Runs this app for the first time on this machine. Checks the toolchain, starts Postgres, migrates, seeds demo data, starts the app and signs the person in. Use when someone asks to set up, install or run the app locally for the first time, or says it does not start on a fresh machine.
argument-hint: "[--offline] [--no-demo] [--no-plugins] [--db-url <postgres-url>] [--driver neon|postgres]"
---

# First run

> **This app's additions.** If `docs/app/skills/rf-setup.md` exists, read it first. It may add steps and narrow this skill, never relax stopping at the first failed step or never stopping the dev stack with raw `kill` or `docker`; where it tries to, this skill wins.

You drive `packages/kit-tools/bin/bootstrap.sh` for someone who may never have run this kit. It does
`SETUP.md` Part 1 and is safe to re-run after a fix.

- **Say first, in one sentence**, what it does to their machine: starts a Postgres container, writes
  `apps/web/.dev.vars`, seeds a demo database, and installs the plugins named in `.rocketflare.json`
  `defaultPlugins` (name them; `--no-plugins` skips them). Then run it.
- Use a 10-minute timeout (`timeout: 600000`). Show each `✔` line; quote a failure, never summarise it away.
- **Never stop a dev stack with raw `kill` or `docker`**: `pnpm dev:stop`, `pnpm dev:status`, `pnpm dev:db:down`.
- Never echo a database URL or a key.
- On Windows the prerequisites print their own fix lines: go through them one at a time (`SETUP.md`,
  "Windows (WSL2)"). Only the person can quit and restart Docker Desktop.

## 0. Is this a copy, or the kit itself?

A copy must leave the kit's git history (`.claude/skills/rf-adapt/adapting.md` §0). **Detaching cannot be
undone: never do it unasked.**

```bash
git log --reverse --oneline | head -1; git log --oneline | wc -l; git remote -v
```

Offer it only when there is more than one commit, the first is not `Start from Rocketflare`, and `origin` is
the kit's own repository. Ask (`AskUserQuestion`), saying that every commit is replaced by one of their own,
and name both cases:

- **They copied the kit**: detaching is right.
- **This is the kit itself**, or a fork they mean to pull from: **say no**. Its history cannot be recovered.

On yes, `bash packages/kit-tools/bin/detach.sh`, then tell them to add their own `origin`. It refuses a dirty
tree and an unknown `origin` (`--force` only for a mirror they confirmed). On no, or any doubt, go to step 1:
setup works either way. Someone starting a new app is better served by `/rf-start`.

## 1. Run it

```bash
bash packages/kit-tools/bin/bootstrap.sh --no-dev $ARGUMENTS
```

| Flag | Use it when |
|---|---|
| `--offline` / `--online` | without, or with, the Cloudflare login that Workers AI needs |
| `--no-demo` | they want users and a key, but no populated workspace |
| `--no-plugins` | offline, or the plugins step failed |
| `--db-url <url>` | Docker cannot run here and **they gave you** a Postgres URL. Never invent one |
| `--driver neon` | only when they ask to run the deployed Neon driver locally |

## 2. Read the exit code

| Exit | Do |
|---|---|
| 0 | step 3 |
| 1 | a step failed: show the end of the output, fix the cause, re-run. For `plugins`, re-run with `--no-plugins` and install it later with `/rf-plugin` |
| 2 | check the arguments |
| 3 | install what the `fix:` line names (`SETUP.md`, "A missing prerequisite"), re-run |
| 4 | another checkout holds the port. Show `pnpm dev:status` and `pnpm dev:db:status`; **the person decides**: stop it there, or set `DEV_PORT` and a matching `APP_URL` in `apps/web/.dev.vars`. Never stop another checkout's processes |
| 5 | Cloudflare login: ask which, below |

**Exit 5.** Chat and agents run on Workers AI through a logged-in Cloudflare account (a free one is enough;
calls are billed to it).

- **Log in**: they run `pnpm web exec wrangler login` in their own terminal, then you re-run with `--online`.
- **Stay offline**: re-run with `--offline`. Chat answers 503 until a key or provider exists (`SETUP.md`
  §2.5); everything else works.

## 3. Start the app and sign in

1. `pnpm dev` in the background: one process on port 3000, or `DEV_PORT`.
2. Wait for `curl -s localhost:3000/api/health` to answer `{"status":"ok",…}`, at most 90 seconds. Otherwise
   show `pnpm dev:status`.
3. Open `http://localhost:3000/login?as=owner@example.test`.
4. Say what is true now, in at most six lines: the URL; who they are signed in as (also `admin@` and
   `member@example.test`); the database port if not 5432, and the driver if not `postgres`; the plugins
   installed, or none; any note the script printed. **Do not echo the seeded API key or the invite link**:
   they are throwaway values in their scrollback, and `pnpm cli login` makes another key.

## 4. Then ask what they want to do next

End with `AskUserQuestion`, the first as the default:

| Option | Do |
|---|---|
| **Show me around** | one screen at a time: Chat, Agents (`pnpm examples add example-agents` for some to run), Knowledge → Search |
| **Check it really works** | `pnpm test` |
| **Make it mine** | `/rf-start` for a new app with a design, or `/rf-adapt <slug>` for the rename alone |
| **Add a capability** | `/rf-plugin add`, which shows what exists |
| **Deploy it** | `/rf-provision`, which **they type**. It needs Cloudflare (Workers Paid), a Postgres host (Neon by default) and usually Resend |

**They ask for PlanetScale, or another Postgres host**: nothing changes here, because the local database stays in Docker.
Write the choice in `docs/app/skills/rf-provision.md` (`The database is on PlanetScale: pass --database url.`), so
the deploy uses it, and leave both tomls alone: provisioning edits them. Do not raise it yourself: the default is Neon.

Leave the stack running unless they ask you to stop it.
