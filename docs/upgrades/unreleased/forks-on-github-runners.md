---
breaking: false
migrations: []
areas: [config]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

A pull request from a fork runs on GitHub's own machines, whatever runner the repository variable `RF_RUNNER` names.

- `ci.yml` and `evals.yml` choose the runner so. Nothing changes for an app that sets no `RF_RUNNER`
- The default stays `ubuntu-latest`. `docs/DEPLOY.md`, "Use four cores", says how a private repository gets a larger one

## How to apply

- Give each job of the app's own workflows that runs on `pull_request` the `runs-on` line of
  `.github/workflows/ci.yml`, if the repository is public and sets `RF_RUNNER`.
  <!-- applies: grep .github/workflows/* vars\.RF_RUNNER -->

## Conflicts to expect

- `.github/workflows/ci.yml` → the `runs-on` line → take the kit's, unless the app names a runner of its own there.

## Verify

- The `Gate` job of a pull request from a branch still runs on the runner `RF_RUNNER` names.
