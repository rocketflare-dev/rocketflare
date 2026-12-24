<p align="center">
  <img src="apps/web/src/ui/public/logo.svg" alt="Rocketflare" width="160" />
</p>

<h1 align="center">Rocketflare</h1>

<p align="center"><strong>The kit for agentic business applications: one multi-tenant app holding every process as a domain, with agents acting on its records under each user's permissions.</strong></p>

Copy it, rename it, and ship an internal tool or a B2B product. The platform work is done: organisations and sign-in,
roles and permissions, background jobs, realtime, file storage, AI chat and agents, and a CLI. It runs as one Cloudflare
Worker over Postgres, with a React UI.

Each new process goes into the same app as another domain, where your agents can already reach it. Outside AI apps
connect to it over MCP, as the person who signed in and with that person's permissions.

The first local run needs no accounts and no keys. The code is written to be worked on with a coding agent.

> Not on Cloudflare? **[Rocketpod](https://github.com/rocketflare-dev/rocketpod)** runs in containers, with Postgres for
> everything. It often lags behind Rocketflare in features.

## Getting started

You need git, Node 26, pnpm 10 and Docker, on macOS, Linux, or Windows through WSL2. Setup helps with what is missing.

**With Claude Code**, paste this in the folder where you keep your projects:

```
I want to build an app with Rocketflare.
Clone https://github.com/rocketflare-dev/rocketflare into a folder I name
(default my-app), read its CLAUDE.md, then run the rf-start skill with me.
Follow its steps in order, and don't settle anything about the app's
design until it asks.
```

It gets the app running, talks through the design with you, and renames everything to your app.

**With one command** (read [`scripts/install.sh`](scripts/install.sh) first, it is short):

```bash
curl -fsSL https://rocketflare.dev/install.sh | bash -s -- myapp
```

**By hand:**

```bash
git clone https://github.com/rocketflare-dev/rocketflare.git myapp && cd myapp
bash packages/kit-tools/bin/detach.sh        # replaces the kit's git history with your own
bash packages/kit-tools/bin/bootstrap.sh     # installs, starts Postgres, adds demo data, opens the app signed in
```

With no email sender, sign-in links are printed in the terminal. With no AI key, chat and agents run on Workers AI, billed to
your Cloudflare account; add `--offline` to the bootstrap to spend nothing. [`SETUP.md`](SETUP.md) has every step and option.

Then:

| To | Run in Claude Code | Or read |
|---|---|---|
| rename it to your app | `/rf-adapt <slug> "Your App"` | [`.claude/skills/rf-adapt/adapting.md`](.claude/skills/rf-adapt/adapting.md) |
| build a stage or a feature | `/rf-build` | [`.claude/skills/rf-build/SKILL.md`](.claude/skills/rf-build/SKILL.md) |
| plan a feature | `/rf-how-do-i` | [`.claude/skills/rf-how-do-i/slice.md`](.claude/skills/rf-how-do-i/slice.md) |
| add a capability someone already built | `/rf-plugin` | [rocketflare.dev/plugins](https://rocketflare.dev/plugins) |
| deploy it (creates paid resources) | `/rf-provision` | [`docs/DEPLOY.md`](docs/DEPLOY.md) |
| take a later release of the kit | `/rf-upgrade` | [`CHANGELOG.md`](CHANGELOG.md) |
| audit its security (spends model budget) | `/rf-security` | [`.claude/skills/rf-security/guide.md`](.claude/skills/rf-security/guide.md) |

The copy is yours. You can edit anything, the kit's own packages included: an upgrade merges the new release into your edits, and
never brings back what you deleted.

## What is in it

**Organisations and access**
- One organisation or many, from the same schema
- Sign-up by invitation, by approval, or open, with an email-domain allow-list
- Roles as data: change what each may do, or add your own ([`.claude/skills/rf-how-do-i/roles.md`](.claude/skills/rf-how-do-i/roles.md))
- Groups, restricted documents, and switches that open a domain to some people or turn it off
- Invitations, ownership transfer, an activity log, and an admin area for the people who run the platform

**Sign-in**
- Magic links, Google, Microsoft, and any OpenID Connect provider (Okta, Entra ID, Keycloak, Auth0)
- Sessions and API keys that can be revoked, rate limits, and CSRF and header protection

**AI**
- Streamed chat and durable agents that can stop to ask a person, wait for days, and carry on
- Anthropic, OpenAI, Workers AI, or any compatible provider, chosen per deployment or per organisation
- A knowledge base: upload PDF, Word, Excel or HTML, and search by meaning and by words, with sources
- An MCP server, so outside AI apps use the same tools
- Spending caps, a record of what agents did, traces, and evals ([`.claude/skills/rf-evals/reference.md`](.claude/skills/rf-evals/reference.md))

**Underneath**
- Job queue, durable workflows, scheduled tasks, realtime updates, email and file storage
- One set of zod contracts shared by the API, the UI and the CLI
- Tests that run against a real Postgres, and one command, `pnpm gate`, that decides whether a change is ready
- Staging and production from tagged releases

**Not included:** billing, OCR of images, prompt versioning, and reporting or export. Analytics dashboards and several other
capabilities are plugins: `pnpm plugin list --available`. [`docs/CONCEPTS.md`](docs/CONCEPTS.md) lists each subsystem's known gaps.

## Stack

| Layer | Choice |
|---|---|
| Runtime | one Cloudflare Worker, with Queues, Workflows, a Durable Object, R2 and cron |
| API | Hono, zod, CASL |
| Database | Postgres 17 with pgvector, and Drizzle. Docker locally; Neon or any Postgres deployed |
| UI | React 19, Vite, Tailwind 4 with DaisyUI 5, React Router 7, TanStack Query 5 |
| CLI | commander |
| Quality | TypeScript, Biome, vitest |

## Layout

```
apps/web/         the Worker (API and UI), migrations, tests
apps/cli/         the command-line client
apps/evals/       AI evals, run by hand
packages/shared/  your app's contracts
packages/kit-*/   the kit's code: twelve packages, each with a README
docs/             the documents below
```

Every command runs from the root: `pnpm dev`, `pnpm seed`, `pnpm test`, `pnpm gate`, `pnpm cli …`. [`KIT.md`](KIT.md) lists them all.

## Documentation

The guides under `.claude/skills/` are plain Markdown: read them yourself, or let the skill of that name walk you through.

| File | Read it when |
|---|---|
| [`SETUP.md`](SETUP.md) | you get a copy running, or configure sign-in, email, AI or a deployment |
| [`.claude/skills/rf-adapt/adapting.md`](.claude/skills/rf-adapt/adapting.md) | you turn the copy into your app: what to rename, what to delete, optional settings |
| [`docs/CONCEPTS.md`](docs/CONCEPTS.md) | you want to know what exists, where it is written down and what it does not do |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | you deploy, release or roll back |
| [`.claude/skills/rf-how-do-i/slice.md`](.claude/skills/rf-how-do-i/slice.md) | you add a feature: where each layer goes |
| [`.claude/skills/rf-how-do-i/roles.md`](.claude/skills/rf-how-do-i/roles.md) | you change who may do what |
| [`.claude/skills/rf-evals/reference.md`](.claude/skills/rf-evals/reference.md) | you want to know whether a prompt or model change helped |
| [`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md), [`.claude/skills/rf-security/guide.md`](.claude/skills/rf-security/guide.md) | you review security |
| [`docs/RLS.md`](docs/RLS.md) | you want to know how the database keeps organisations apart, or turn that on in an older app |
| [`docs/plugin-api.md`](docs/plugin-api.md) | you write a domain or a plugin: every name it may import |
| [`.claude/skills/rf-provision/deployer.md`](.claude/skills/rf-provision/deployer.md) | you build a service that deploys kit apps |
| [`CLAUDE.md`](CLAUDE.md), [`KIT.md`](KIT.md) | you are a coding agent: start here |

## Contributing

Bug reports, ideas and pull requests to the kit are welcome: [`CONTRIBUTING.md`](CONTRIBUTING.md) and
[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md). Report a vulnerability privately, as [`SECURITY.md`](SECURITY.md) says. How the kit is
audited: [rocketflare.dev/security](https://rocketflare.dev/security/).

## Licence

[MIT](LICENSE).
