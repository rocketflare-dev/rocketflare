---
breaking: false
migrations: []
areas: [docs, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An app gets a README of its own, written at the design's sign-off and kept up to date by each build, and a change to
documents alone no longer needs the full gate before a push.

- `pnpm map` does not finish the integrate phase of a build while `README.md` still opens with the kit's own line.
- `pnpm kit:upgrade` leaves the root `README.md` to the app, as it does `CHANGELOG.md`.
- `pnpm gate --changed` ends with "you can push" when only documents, generated references or versions changed, by the
  rule CI uses for a pull request. It then runs lint and the tests that read those files. Otherwise it says which file
  ships the document. That rule no longer counts a comment in a `.toml`, what a `package.json` says of its own package, a
  package's `release.json` or a `*.cases.ts` file, so more pull requests of documents skip the full run.
- `.claude/rules/kit/code-quality.md` says where an app's facts go: a short README for people, a short root `CLAUDE.md`,
  and a `CLAUDE.md` in each domain's folder. `pnpm map` asks each build to write them so, and
  `/rf-context` reviews an app against it, the README included, and moves what is in the wrong place.
- The skill `rf-agent-docs` is now `rf-context`. `/rf-upgrade` runs its check at the end and offers the review when it
  finds something.

## How to apply

- Rename `docs/app/skills/rf-agent-docs.md` to `docs/app/skills/rf-context.md`, and its text's mentions of the skill.
  <!-- applies: exists docs/app/skills/rf-agent-docs.md -->
- Run `node .claude/skills/rf-context/check.mjs`. When it names the size of `README.md` or the root `CLAUDE.md`, run
  `/rf-context` in a pull request of its own. <!-- applies: always -->
- Replace the kit's `README.md` with the app's own: what the app is, who uses it, what works today, and how to run and
  deploy it. The next `pnpm map` build asks for it if you leave it.
  <!-- applies: present README.md The kit for agentic business applications -->

## Conflicts to expect

None.

## Verify

- `README.md` describes the app.
