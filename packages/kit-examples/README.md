# @rocketflare/kit-examples

The kit's worked examples: app domains written as an app writes its own, kept here so every copy can
read them and `kit:upgrade` keeps them current. **No app imports this package.** An app takes an
example by copying it into its own tree with `pnpm examples add <id>`; the copy is then the app's
domain, free to edit and never upgraded. Only the test kit's fixture app wires the package, so the
examples' tests run on every kit gate.

| Example | What it shows |
|---|---|
| `example-hr` | leave requests and their approval: a tenant table, thin routes over services, a public function, an event, an agent tool, its own knowledge collection, a page behind a flag |
| `example-sales` | a lead pipeline that depends on `example-hr`: a call through its `public.ts`, a handler of its event, a section in its slot, agents and a chat card, and a CLI half |
| `example-agents` | the three example agents and nothing else: one forced tool call with an approval (`summarize-text`), a tool loop over the knowledge base (`research-topic`), decisions that escalate to it (`triage-research`); their run forms and output views (`agentForms`, `agentOutputs`), and their eval suites |

## Where it sits

Imports: `@rocketflare/kit-contracts`, `@rocketflare/kit-sdk`, `@rocketflare/kit-cli` (a CLI half's
`plugins/api`), as any app domain may, and `@rocketflare/kit-core` only in
`src/registry.test-d.ts`, the type registrations its own typecheck compiles against (no example holds it).
An example's eval suites import `@rocketflare/kit-evals`; they are compiled and run only where they are
copied (`apps/evals`), never in this package.

Its tests import the test kit by name, as every package's do.

Imported by: the test kit's fixture app (`packages/kit-testkit/kit-app/`), and nothing else.

## Folders

Each example mirrors where an app domain lives, with the same id, so the copy is a move of folders:

| Folder | Copied to |
|---|---|
| `src/<id>/web/` | `apps/web/src/<id>/` |
| `src/<id>/shared/` | `packages/shared/src/<id>/` |
| `src/<id>/cli/` | `apps/cli/src/<id>/` |
| `src/<id>/evals/` | `apps/evals/` (its `suites/`, `datasets/` and `baselines/`, each name carrying the id) |
| `tests/<id>/` | `apps/web/tests/<id>/` |

A CLI half's test sits beside its command (`src/<id>/cli/*.test.ts`), where the copy lands it and the
CLI's own vitest collects it; the package's `pkg-cli` project runs it here.

## Imports

Inside one of those folders a file imports relatively. Across them, or into another example, it imports
only a specifier in `EXAMPLE_SPECIFIER_TABLE` (kit-tools' `plugins/examples-copy.mjs`), which the
copy rewrites to the app's spelling: `@rocketflare/kit-examples/<id>/shared` is
`@rocketflare/shared/<id>/index`, `…/<id>/web/public` is `@/<id>/public`, and a test's
`@rocketflare/kit-testkit/…` is `@testkit/…`. Anything else is a kit package's public subpath. Never `@/`,
`@testkit/` or `@rocketflare/shared`.

## Public and private

Public is what `package.json` `exports` lists: the halves the fixture app wires and the modules an
example's tests reach across its folders. Each subpath is its file's path under `src/`.

## Where a new thing goes

- **A new example:** `src/<id>/{web,shared,cli}/` and `tests/<id>/`, the id an app domain id (`example-…`),
  its subpaths in `exports`. Wiring it into the fixture app is the kit repository's job
- **A file in an example:** where it would sit in the app domain, under the matching folder
- **A new crossing between folders:** a row in `EXAMPLE_SPECIFIER_TABLE`, never a relative path out of a
  folder

## Rules you must not break

- **Write it as app code.** An example is read as the way to build a domain, and becomes one when copied:
  it keeps every rule an app domain keeps (`.claude/rules/kit/domains.md`), tenant isolation first
- **Nothing imports it but the fixture app.** An app that wants an example copies it

## Testing it

What a package test may import and how to run it: `.claude/rules/kit/testing.md`.

- `pnpm test --kit kit-examples`
- `pnpm --filter @rocketflare/kit-examples typecheck`
