---
breaking: false
migrations: []
areas: [docs, rules, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The kit's guidance states present facts only, each in one place, and is far shorter: an agent loads less of it for every edit. The app behaves as before.

- Each kind of file has one job. `KIT.md` says how to work in a folder of the app; a package's `README.md` says what its code promises and where a new thing goes; `.claude/rules/kit/` holds rules that span folders; `docs/CONCEPTS.md` gives an overview of each subsystem, its traps and its known gaps.
- Every file above, the `rf-*` skills and `docs/KIT-API.md` are rewritten. What the code or its comments already say is gone, and so are decision records, issue numbers and dated measurements.
- `docs/CONCEPTS.md` keeps its section numbers. Many bold titles inside a section are gone.
- `README.md`, `SETUP.md`, `apps/cli/README.md`, `docs/upgrades/README.md` and the documents under `docs/` are rewritten the same way, checked against the code.
- **Corrected where following the old text did harm**: production does not check for a green gate run; production never logs a magic link, so `--skip-email` there needs another sign-in method; on a Postgres that is not Neon, most `pnpm provision` phases would create or migrate a Neon project; set the data jurisdiction before the bucket exists.
- `docs/CONNECTORS.md` is removed. The `connectors` and `m365` plugins hold that guide: `packages/plugin-connectors/` in an app that installed them.
- **The kit's rules load for a new domain and a new plugin.** A domain's and a plugin's pages load the UI rule, a plugin's tables the database rule, a domain's server code the slot rules, its tools the tool rule, and its API tests the API test rule. `apps/web/src/*/ui/index.ts` and a plugin's UI entry load the nav rule; pages no longer do.
- **`pnpm provision` no longer sends anyone to the logs for a production sign-in link**, which production never writes. `all` warns first when `--skip-email` would leave production with no way to sign in.
- Corrected: a job with no stamp runs as its unit's system actor; the parity test compares `[[services]]` bindings; `coreEdits` lines in a host are removed by hand.

## How to apply

- Point any link of your own to a decision number (`D31`, `D42`, …), or to a title inside a `docs/CONCEPTS.md` section, at the section instead.

## Conflicts to expect

Any of these files the app edited. Take the kit's version, and move the app's own lines into its `CLAUDE.md`, `.claude/rules/app/` or `docs/app/`.

## Verify

- `pnpm gate` passes.
