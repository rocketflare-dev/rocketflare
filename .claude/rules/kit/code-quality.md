---
paths:
  - "**/*.ts"
  - "**/*.tsx"
  - "**/*.mjs"
  - "**/*.md"
---

# Code Quality

## The gate

`pnpm gate --changed` while you work, the full `pnpm gate` before a push, unless `--changed` ends with "you can
push": it found only documents. The full gate is the judge: a gentler check
(Biome without `--error-on-warnings`, one package's typecheck) passes what it fails. Commit
`apps/web/worker-configuration.d.ts` if the typecheck changed it.

Biome skips every kit and installed plugin package, edited or not. A `⚠` line is a budget or a style the
kit chose: it never fails an app's gate. Where a rule's letter costs real work for no gain, take the
pragmatic fix and record the reason beside the code; never loosen the rule to make a case fit.

## TypeScript

- `pnpm lint:fix` before fixing by hand. A warning fails `pnpm lint`
- No `any` in `src/**` without a `// biome-ignore` line saying why
- `tsc` is TypeScript 7: no `baseUrl`, and no stable API. Code that parses TypeScript imports
  `typescript6` or `oxc-parser`, never `typescript`
- Never hand-write an `Env` interface: the app's type is `AppBindings` (`apps/web/src/env.ts`), and kit
  code names `RegisteredBindings`
- Infer a type from its zod schema. Import a type you depend on by name, never through
  `Parameters<typeof fn>`, which hides the dependency from the boundary check

## Docs in sync (Non-Negotiable)

A behaviour change updates its doc in the same PR. The table names the kit's files. **In an app**, write
to the app's own instead, as "Where an app's facts go" says.

| You changed | Update |
|---|---|
| a capability, a mode, a default | the rule, guide or skill that states it, and the "Known gaps" of its `docs/CONCEPTS.md` entry |
| a command, an env name, a setup step | `SETUP.md`, `apps/web/.dev.vars.example`, `README.md`; `packages/kit-tools/bin/bootstrap.mjs` and `.claude/skills/rf-setup/SKILL.md` if setup runs it |
| a skill or its flags | the skill's files, `README.md` "Getting started" |
| a binding, a toml key, the release flow | `docs/DEPLOY.md`, both `wrangler*.toml` comments |
| a convention in a layer | its `.claude/rules/kit/*.md`, `KIT.md` or package `README.md` |
| a plugin slot or the plugin contract | `apps/web/src/plugins/KIT.md`, the matching rule, `.claude/skills/rf-plugin/reference.md` |
| a CLI command, flag or exit code | `apps/cli/README.md`, `.claude/rules/kit/cli.md` |
| a rename target | `.claude/skills/rf-adapt/adapting.md` |

Delete a superseded doc in the same PR.

## Where an app's facts go

One fact, one place: the narrowest file that loads when it is needed.

| File | Read by | Holds |
|---|---|---|
| `README.md` | a person new to the app | what it is, who uses it, what works today, how to run and deploy it, links. About 80 lines at most: no domain's details, no rules for agents |
| the root `CLAUDE.md`, under `## This app` | every agent session, so each line costs every task | two or three lines on the app, one line a domain with its folder, and only what holds everywhere. About 80 lines at most |
| `apps/web/src/<domain>/CLAUDE.md` | an agent touching that domain | what the code does not show: its rules and why, its traps, the kit edits it rests on, the test that pins each. No file when there is nothing to say |
| `.claude/rules/app/<topic>.md`, with `paths:` | an agent touching matching files | a convention that crosses domains |
| `docs/app/<topic>.md` | whoever a pointer sends there | a procedure or a long explanation |

When the root file outgrows its limit, move each domain's lines to that domain's `CLAUDE.md`.

## Secrets

- Local secrets live in `apps/web/.dev.vars`, provisioning tokens in `apps/web/.provision.env`; both are
  git-ignored. `[vars]` and `.env.test` hold no secret
- **Never park another credential in a `.dev.vars` comment**: every tool that opens the file reads it
- Never log or print a connection string, token or key
- A leaked credential is rotated first, then removed from history; never allowlist it. A test value that
  looks like one contains `notasecret` or `fake` inside the quotes
