---
paths:
  - "**/*.ts"
  - "**/*.tsx"
  - "**/*.mjs"
  - "**/*.md"
---

# Code Quality

## The gate

`pnpm gate` before every commit; `pnpm gate --changed` while you work, the full gate before a
push. It is the judge: a gentler check (Biome without `--error-on-warnings`, one package's
typecheck) passes what it fails. `typecheck` regenerates `apps/web/worker-configuration.d.ts`:
commit it if it changed.

UI bundle ceilings (start-up and view sizes) only warn, in the kit repository too. In an app, a
budget the kit chose (contrast, chunk discipline, design-lint bans) also warns and never fails
the gate, nor holds the guard's `Stop`; only harm or a real platform limit (Cloudflare's) fails
(`checkSeverity`, `packages/kit-tools/src/repository/kit-repository.mjs`). `pnpm gate --changed`
lints with the flags of the app's own `lint` script. The kit
repository is strict about its own numbers, in kit-only tests (`docs/CONCEPTS.md` §13.6).

Kit rules are guides: where a rule's letter costs real work for no gain, take the pragmatic fix
and record the exception (the reason, beside the code or in the commit). Never loosen the rule
itself to make a case fit.

## Style and TypeScript

- Biome (`biome.json`): `pnpm lint:fix` before fixing by hand; a warning fails `pnpm lint`.
  `useMathMinMax` is off on purpose: its fix turns `a < b ? a : b` over strings (ISO dates) into
  `Math.min`, which is `NaN`
- `src/**` in any package uses no `any` without a `// biome-ignore` line saying why (tests and
  scripts may)
- `tsc` is TypeScript 7 (native): no `baseUrl`, so `paths` entries are `./`-relative. It has no
  stable JavaScript API, so code that PARSES TypeScript imports `typescript6` (a dev dependency),
  or `oxc-parser` when a parse is all it needs. Never import `typescript` for its API
- Never hand-write an `Env` interface: bindings are the generated `Cloudflare.Env`; the app's type
  is `apps/web/src/env.ts`'s `AppBindings`, and kit code names `RegisteredBindings`
- Infer types from zod schemas (`z.infer`) rather than duplicating interfaces
- Name a type you depend on: import it. Never derive it with `Parameters<typeof fn>[n]` or
  `ReturnType<typeof fn>` to keep an import out of a boundary check: the dependency is still
  there, only hidden

## Docs in sync (Non-Negotiable)

Changing behaviour changes the doc in the same PR. The table names the kit's files. **In an app**
they are the kit's (`kit:upgrade` replaces one whole while the app has not changed it), so the
app's change goes in its own: `docs/app/` for capabilities, setup and deploy steps,
`.claude/rules/app/` and the directory's `CLAUDE.md` for conventions (`docs/CONCEPTS.md` §13).

| You changed | Update |
|---|---|
| **kit repository only:** any behaviour a copy could want | a porting-note fragment (`docs/upgrades/README.md`, "Writing one"); an app writes none |
| a capability, a mode, a default | `docs/CONCEPTS.md` section + its "Known gaps" |
| a command, an env name, a setup step | `SETUP.md`, `apps/web/.dev.vars.example`, `README.md` commands; root `package.json` scripts if it should be reachable from the root; `packages/kit-tools/bin/bootstrap.mjs` and `.claude/skills/rf-setup/SKILL.md` if setup runs it |
| a skill or its flags | the skill's files, `README.md` "Getting started", `docs/CONCEPTS.md` §13 |
| a binding, a toml key, the release flow | `docs/DEPLOY.md`, both `wrangler*.toml` comments |
| a convention in a layer | the matching `.claude/rules/kit/*.md` or directory `KIT.md` |
| a plugin slot or the plugin contract | `docs/CONCEPTS.md` §16, the matching `.claude/rules/kit/*.md`, `apps/web/src/plugins/KIT.md` |
| a CLI command, flag or exit code | `docs/CONCEPTS.md` → CLI, `.claude/rules/kit/cli.md` |
| a rename target | `docs/ADAPTING.md` |

A superseded doc is deleted in the same PR: git history is the archive.

## Secrets hygiene

- Secrets live in `apps/web/.dev.vars` (git-ignored) locally and `wrangler secret put` deployed;
  `[vars]` and `apps/web/.env.test` hold non-secrets and dummy values only. Provisioning tokens
  live in `apps/web/.provision.env` (git-ignored, 0600), never in `.dev.vars`. Resource ids
  (Hyperdrive, KV) are not secrets
- **`.dev.vars` comments are no place for other credentials**: a commented-out connection string
  is still a credential on disk, read by every tool that opens the file
- `gitleaks` runs in CI. On a real credential: rotate it first, then fix the history; never
  allowlist it. A test value that looks like a secret contains `notasecret` or `fake` inside the
  quoted value (`'sk_notasecret_…'`); `.gitleaks.toml` allows by that shape, so a new fixture
  needs no entry
- Never log or print a connection string, token or key; the CLI prints key prefixes only
