---
breaking: false
migrations: []
areas: [ci, plugins]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`.gitleaks.toml` allows `packages/plugin-<id>/release.json`. A package plugin installs that file, sha256 hashes keyed by path, and gitleaks' `generic-api-key` rule flagged them as it did the kit's own `release.json`: an app installing a package plugin failed its gitleaks job.

## How to apply

- Add `'''packages/plugin-[^/]+/release\.json'''` to `[allowlist] paths` in your `.gitleaks.toml`.

## Conflicts to expect

None, unless your `.gitleaks.toml` allowlist changed: add the path by hand.

## Verify

- `gitleaks git --redact --exit-code 1 .` reports no leak in a `packages/plugin-*/release.json`.
