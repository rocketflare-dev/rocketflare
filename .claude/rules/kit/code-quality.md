---
paths:
  - "**/*.ts"
  - "**/*.tsx"
  - "**/*.mjs"
  - "**/*.md"
---

# Code Quality

## Pre-commit gate (zero tolerance)

```bash
pnpm gate
```

Lint, typecheck, test, build — the same command a copy's CI runs as its one job (`pnpm gate
--list` for the steps, `pnpm gate test` for one of them,
`--keep-going` to see every failure at once). `pnpm test` inside it starts the test database
itself and runs the driver conformance pass under both drivers (docs/CONCEPTS.md §4).
`typecheck` regenerates `apps/web/worker-configuration.d.ts` (`wrangler types`); commit the file
if it changed — it is not a gate check, the compile against the fresh types is.

While you work, `pnpm gate --changed` runs each step over what the branch changed since its merge
base with `origin/main`: lint on those files, typecheck/test/build in the packages they reach,
only the web tests their imports reach. A config, lockfile, migration or harness change makes it
the full gate. Run the full `pnpm gate` before you push (docs/CONCEPTS.md §4).

## Style (Biome 2, `biome.json`)

- Single quotes, `asNeeded` semicolons, 100 columns, 2-space indent, trailing commas `es5`
- `import type` / `export type` are errors when violated; unused variables and imports are errors
- `useMathMinMax` is off: its fix rewrites `a < b ? a : b` over strings (ISO dates) into
  `Math.min`, which is `NaN`
- `pnpm lint:fix` before manual fixes; `pnpm lint` (a warning fails it, as an error does) is the gate's `lint` step
- `apps/*/tests/**` and `apps/*/scripts/**` may use `any`; `src/**` in any package may not without a
  `// biome-ignore` line that states why

## TypeScript

- Strict, ES2022, bundler resolution, `noEmit` in `tsconfig.base.json`; each package extends it
  (`apps/web/tsconfig.json` covers its `src`, `tests`, `scripts`; `apps/cli`, `packages/shared` theirs).
  `pnpm typecheck` runs all three
- `tsc` is TypeScript 7 (the native compiler): no `baseUrl` (removed in 7), so `paths` entries are
  `./`-relative. TypeScript 7 has no stable JavaScript API, so code that PARSES TypeScript — the
  source-scanning guards in `tests/config/` (`driver-results`, `driver-conformance`,
  `shared-imports`, `unscoped-allowlist`) and `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` — imports `typescript6`
  (`npm:typescript@6.0.3`, a dev dependency at the root and in `apps/web`) instead, or `oxc-parser`
  where a parse is all it needs (`packages/kit-tools/src/plugins/internal/surface.mjs`, `module-exports.mjs`). Never import
  `typescript` for its API
- Alias `@/*` → `apps/web/src/*` (web only). Shared contracts are imported as `@rocketflare/shared/<module>`
  (workspace link, resolved to `packages/shared/src/<module>.ts` — TS source, no build). `packages/shared`
  imports nothing from `apps/web` or `apps/cli` — it must bundle for the browser; `apps/cli` never
  imports `apps/web`
- Bindings are typed by the generated `Cloudflare.Env`; do not hand-write an `Env` interface. The
  app's binding type is `apps/web/src/env.ts`'s `AppBindings`, which registers itself in the kit's
  type registry; kit code names `RegisteredBindings` (`@rocketflare/kit-contracts/registry/registry`) instead
- Infer types from zod schemas (`z.infer`) rather than duplicating interfaces
- Name a type you depend on: import it. Never derive it with `Parameters<typeof fn>[n]` or
  `ReturnType<typeof fn>` to keep an import out of a boundary check — the
  dependency is still there, only hidden. An honest import that adds a baseline line is the right
  answer until the code that removes the dependency lands

## Contracts first

New or changed API surface starts as a zod schema: the kit's in `packages/kit-contracts/src/`, an
app's in `packages/shared/src/` (`@rocketflare/shared`). Then server validation, then the UI and the CLI parse the response with the same schema. The error envelope is `{ error, statusCode, code?,
details? }` (`@rocketflare/kit-contracts/errors`) everywhere, including validation failures.

## Docs in sync (Non-Negotiable)

Changing behaviour changes the doc in the same PR. The table names the kit's files, which is what
to update in the kit repository. **In an app** they are the kit's: `kit:upgrade` replaces one
whole while the app has not changed it, and leaves a changed one alone with the kit's diff. So the
app's change goes in its own (`docs/app/` for capabilities, setup and deploy steps,
`.claude/rules/app/` and the directory's `CLAUDE.md` for conventions; `docs/CONCEPTS.md` §13).

| You changed | Update |
|---|---|
| **kit repository only:** any behaviour an adopted copy could want | a fragment, `docs/upgrades/unreleased/<slug>.md` (one per PR, so parallel PRs never conflict; the single `unreleased.md` is still accepted) — the ONLY thing that carries a change into the copies people are running (`docs/upgrades/README.md`); `kit.yml` fails a PR touching `apps/**` or `packages/**` without one. **An app built from the kit writes none**: the rename removes the folder and its check, and an app releases by tagging its own version. **Write it in the note format** (`docs/upgrades/README.md` § "Writing one"): four headings, paragraph 1 of "What changed" is lifted verbatim into `CHANGELOG.md` so it is one standalone sentence of ≤ 40 words, no `###` sub-headings, "How to apply" self-contained (a fragment's steps unnumbered: the release numbers them), aim for ≤ 150 lines (longer passes, with a warning that a release is due), rationale linked from `docs/CONCEPTS.md` rather than restated |
| a capability, a mode, a default | `docs/CONCEPTS.md` section + its "Known gaps" |
| a command, an env name, a setup step | `SETUP.md`, `apps/web/.dev.vars.example`, `README.md` commands; root `package.json` scripts if a new package script should be reachable from the root; `packages/kit-tools/bin/bootstrap.mjs` (the step that runs it and its verify line) and `.claude/skills/rf-setup/SKILL.md` (the step table) |
| a skill or its flags | the skill's `SKILL.md` (and its companion `checklist.md` / `reference.md`), `README.md` "Getting started", `docs/CONCEPTS.md` §13 |
| a binding, a toml key, the release flow | `docs/DEPLOY.md`, both `wrangler*.toml` comments |
| a convention in a layer | the matching `.claude/rules/kit/*.md` and `apps/web/src/<dir>/KIT.md` / `packages/shared/KIT.md` |
| a plugin slot, the plugin contract or the reference plugin | `docs/CONCEPTS.md` §16 + the matching `.claude/rules/kit/*.md` + `apps/web/src/plugins/KIT.md` |
| a MEMBER of a declared plugin API entry — `@rocketflare/kit-sdk/*`, `@rocketflare/kit-contracts/plugins/api`, the CLI's `@rocketflare/kit-cli/plugins/{api,types}`, `@testkit/*` | `node packages/kit-tools/bin/plugin-api-doc.mjs` and commit `docs/plugin-surface.json` and `docs/plugin-api.md` — the kit's published plugin API, whose freshness `kit.yml` checks (a copy publishes none, so its gate does not). There is no version to bump: the ledger IS the contract, and a plugin naming a symbol it no longer carries fails `pnpm plugin check` by name, with its replacement import |
| a CLI command, flag or exit code | `docs/CONCEPTS.md` → CLI, `.claude/rules/kit/cli.md` |
| a rename target | `docs/ADAPTING.md` |

A superseded doc is deleted in the same PR that supersedes it — git history is the archive. Never
leave a stale document sitting beside a current one.

## Secrets hygiene

- Secrets exist in `apps/web/.dev.vars` (git-ignored) locally and `wrangler secret put` in deployed envs.
  `[vars]` and `apps/web/.env.test` hold non-secrets and dummy values only. The CLI keeps its API key
  in `~/.rocketflare/config.json` (0600) — never in the repo, never printed in full. The provisioning
  tokens (Cloudflare, Neon, Resend full-access) live in `apps/web/.provision.env` (git-ignored, 0600,
  written by `pnpm provision tokens`; an exported variable overrides it) — never in `.dev.vars`, never
  printed: `redact()` masks the exact values
- **`.dev.vars` comments are not a safe place for alternate credentials.** A commented-out
  connection string is still a credential on disk read by every tool that opens the file. Keep
  other environments' strings in your password manager, not in the file
- `gitleaks` runs in CI over the full history of the commit checked. If it fires on a real
  credential, rotate it first, then fix the history; a real credential is never allowlisted.
  `.gitleaks.toml` allows by shape, never by rule: a test value that looks like a secret contains
  `notasecret` or `fake` inside the quoted value (`'sk_notasecret_…'`, `"fake-token-…"`); quoted
  UUIDs and sha256 hashes keyed by a file path are allowed. A new fixture needs no allowlist entry
- Never log a connection string, token or key; `packages/kit-tools/bin/cf-provision.sh` redacts them for that
  reason; the CLI prints key prefixes only
- Resource ids (Hyperdrive, KV) are not secrets and are committed in the tomls
