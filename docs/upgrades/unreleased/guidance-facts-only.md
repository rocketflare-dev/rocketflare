---
breaking: false
migrations: []
areas: [docs, rules, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's guidance is shorter and loads where the work happens: five guides moved from `docs/` into the skills that use them, and the kit's porting notes no longer ship to an app.

- These files moved. An untouched old one is deleted and the new one added:

| Old path | New path |
|---|---|
| `docs/EVALS.md` | `.claude/skills/rf-evals/reference.md` |
| `docs/DEPLOYER.md` | `.claude/skills/rf-provision/deployer.md` |
| `docs/SECURITY-AUDIT.md` | `.claude/skills/rf-security/guide.md` |
| `docs/ADAPTING.md` | `.claude/skills/rf-adapt/adapting.md` |
| `docs/ROLES.md` | `.claude/skills/rf-how-do-i/roles.md` |
| `docs/NEON-DRIVER.md` | `.claude/rules/kit/database.md` and `packages/kit-core/src/db/README.md` |
| `docs/KIT-API.md` | `docs/CONCEPTS.md` §21, `KIT.md` and `packages/kit-testkit/README.md` |
| `docs/plugin-surface.json` | `packages/kit-tools/plugin-surface.json` |

- `docs/CONNECTORS.md` is removed. The `connectors` and `m365` plugins hold that guide.
- The porting notes stay in the kit's repository. `pnpm kit:upgrade` reads them from the release it fetches, as before, and deletes the app's untouched copies; its report names each note under `.upgrade/<version>/tree/`.
- `docs/CONCEPTS.md` is an index: it keeps its section numbers and says where each fact is written down. Many titles inside a section are gone.
- `KIT.md` says how to work in a folder of the app. A package's `README.md` is for someone editing that package. `.claude/rules/kit/` holds what applies across folders, with new rules for writing an agent and for declaring a domain.
- The kit's rules load for a new domain and a new plugin: their pages, tables, server code, tools and API tests.
- **Corrected where following the old text did harm**: production does not check for a green gate run; production never logs a magic link, so `--skip-email` there needs another sign-in method; on a Postgres that is not Neon, most `pnpm provision` phases would create or migrate a Neon project; set the data jurisdiction before the bucket exists.
- `pnpm provision` no longer sends anyone to the logs for a production sign-in link. `all` warns first when `--skip-email` would leave production with no way to sign in.
- An upgrade no longer offers the app the kit's changes to the kit's own `SECURITY.md`.

## How to apply

- In `SECURITY.md`, cite `.claude/skills/rf-security/guide.md` in place of `docs/SECURITY-AUDIT.md`. <!-- applies: exists SECURITY.md; done: SECURITY.md rf-security/guide\.md -->
- In the app's own Markdown, replace each path under `docs/` that moved with its new path: the table in this release's "What changed"; `docs/CONNECTORS.md` has no new path, so name the plugin's own guide. <!-- applies: grep **/*.md docs/(?:(?:EVALS|DEPLOYER|SECURITY-AUDIT|ADAPTING|ROLES|NEON-DRIVER|KIT-API|CONNECTORS)\.md|plugin-surface\.json) -->
- In the app's own code, replace each comment or path naming a kit document that left `docs/` with its new path: the table in this release's "What changed"; `docs/CONNECTORS.md` has no new path, so name the plugin's own guide. <!-- applies: grep **/*.ts* docs/(?:(?:EVALS|DEPLOYER|SECURITY-AUDIT|ADAPTING|ROLES|NEON-DRIVER|KIT-API|CONNECTORS)\.md|plugin-surface\.json) -->
- In the app's own text, replace a link to a kit decision number (`D31`) with the section of `docs/CONCEPTS.md` it meant. <!-- applies: grep **/*.md \(D[0-9]{1,2}\) -->

## Conflicts to expect

- A moved file the app edited → it stays at the old path, with the app's edits, and the kit's version arrives at the new path → move the app's own lines into its `CLAUDE.md`, `.claude/rules/app/` or `docs/app/`, then delete the old file.
- A porting note under `docs/upgrades/` the app edited → it stays → delete it, or keep it as the app's own.
- Any other guidance file the app edited → take the kit's version, and move the app's own lines as above.

## Verify

- `pnpm gate` passes.
- `node .claude/skills/rf-agent-docs/check.mjs` names no missing path.
