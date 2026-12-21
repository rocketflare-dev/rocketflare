---
breaking: false
migrations: []
areas: [tools, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports: []
---

## What changed

A new command, `pnpm map`, holds a build's map in the git-ignored `.rocketflare/build/`: the destination, the person's rules (`R<n>`), decisions, features and tickets (`T<n>`), and the person's words in `request.md`. `pnpm map next` moves through the phases (setup with `--app`, chart, contracts, build, integrate, verify, report) only when the current one's check passes, and prints each ready ticket's brief. A subagent's last step is `pnpm map done T<n>` with its report on stdin, which is refused unless each of its rules names a test (`R<n>: <file>:<test name>`, the file holding the name) or says `R<n>: not built: <reason>`. A finished or stopped build moves to `.rocketflare/builds/<date>-<slug>/`. `pnpm map --help` lists the verbs. The rename keeps the two folder names as they are, like `~/.rocketflare/security-runs`.

## How to apply

- Take the kit-tools change, the `map` script in the root `package.json` and the `.rocketflare/build/` and `.rocketflare/builds/` lines in `.gitignore`. <!-- applies: always; done: package.json packages/kit-tools/bin/map\.mjs -->

## Conflicts to expect

- The root `package.json` `scripts` and `.gitignore`, where the app added lines of its own: keep both.

## Verify

- `pnpm map --help` exits 0.
- `pnpm test --kit kit-tools config packages/kit-tools/tests/config/map-lib.test.ts` passes.
