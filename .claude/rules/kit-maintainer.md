# Maintaining the kit

This file exists only in the kit repository and is always loaded here. The procedures, with their
commands, are in `CONTRIBUTING.md`: read the section named below before you do one.

## What a copy receives

- **Text about a tool only the kit has goes in kit-only files**: here, `CONTRIBUTING.md`, `docs/plans/`.
  Never in a `KIT.md`, a package README, a `CLAUDE.md` stub, `.claude/rules/kit/`, an app's skill or
  `docs/CONCEPTS.md`. When `kit-only-mentions.test.ts` fails, move the text; do not add to its list
- Writing or trimming guidance: `.claude/rules/kit-guidance.md`, which loads with the guidance files
- **A behaviour change a copy could want adds a porting-note fragment**,
  `docs/upgrades/unreleased/<slug>.md`, in the same commit: copies take a change by reading it, and
  `kit.yml` fails without one. How: `docs/upgrades/README.md`, "Writing one"

## What the kit may assert in an app

The kit proves the kit; an app's gate asserts only what the app's own choices can break. Before adding a
check that runs in an app, name the app choice that would fail it. If you cannot, the check is kit-only.

- **Harm fails everywhere**: tenant isolation, role conformance, Node APIs, global scope, tool egress,
  secrets, binding parity, real platform limits
- **Opinion warns in an app and fails only here**: bundle ceilings, the look, naming, thin routes and
  pages, boundaries between the app's own domains. Go through `kitChoice` / `checkSeverity`; never read
  `.rocketflare.json` `app` inline
- A harm check is a kit check (`packages/kit-testkit/README.md`, "Where a new thing goes"). Its
  exemptions live in the app's `kit-checks.ts` under a key in `KIT_CHECK_KEYS`, each with a reason. A pin
  of the kit's own scaffold or defaults goes in `apps/web/tests/kit-only/`
- **A failure in the field over a legitimate app choice joins `scripts/lib/divergent-recipe.mjs` in the
  commit that fixes it** (`CONTRIBUTING.md`, "The divergent copy")
- **A kit test never borrows a plugin's, an example's or another file's keys**: an app deletes them, and
  two files resetting one flag delete each other's rows. Use the fixture agents
  (`packages/kit-testkit/src/fixtures/fixture-agents.ts`) or register your own key
- A test that reads a kit file names it by key (`kitFile`, `readKitFile` in
  `packages/kit-tools/src/repository/kit-files.mjs`), never by a computed path

## Package boundaries

- `pnpm kit:boundaries` holds them, and the gate does not run its conformance and actor rules: run it
  after changing what a package exports or imports. Before a new module, contract or public function:
  `CONTRIBUTING.md`, "Package boundaries"
- **Its baselines, and the thin-pages one, only shrink.** Never edit or hand-merge one, never let
  `--update` add a line, and never change a rule to silence a line without saying so in the commit
- A package file never imports `@/`, `@testkit` or a path out of its package. A package's test reads only
  its package and the test kit's fixture app

## Generated files

- **After any edit under `packages/kit-*`, a README included, run `pnpm kit:regen`**. What it writes, and
  the generated files it does not (the baselines, the fixture app): `CONTRIBUTING.md`, "Generated files"
- On a merge conflict in a generated file take either side, finish the sources, then run it. Never
  hand-merge one
- A change to a public export is declared in its porting note's `exports`. A removal or an incompatible
  change needs the row deprecated in a released ledger first, and ships at least one minor later
  (`CONTRIBUTING.md`, "Changing the public surface")

## Verifying a change

- **CI first**: push on a green `pnpm gate`, never a red one, and let the pull request run the copy jobs.
  `pnpm ci:local <job>` before a push only when the change could break that job: the table in
  `CONTRIBUTING.md`, "Every CI job, locally". A brief to a sub-agent says so too
- **A change to the platform seam is verified on the real artefact too**: `pnpm seed` under plain Node,
  and `pnpm dev` on a free `DEV_PORT`. The tests alias `cloudflare:workers`, so they pass an import
  mistake
- A change to access control proves its tests with mutations, and reports the table

## Releases

- `CONTRIBUTING.md`, "Cutting a release", step by step. **A pushed tag never moves**
- A new kind of scaffold file that runs by itself (a hook, a workflow, a script) gets a rule in
  `packages/kit-tools/src/upgrade/runs-code.mjs`, so the upgrade report lists it
- Model ids, prices and picker lists go stale with every vendor release: the `kit-models` skill
