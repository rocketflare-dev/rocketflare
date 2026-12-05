---
breaking: false
migrations: []
areas: [ci]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The secrets scan allows by shape instead of by file, so a new fixture or generated manifest no longer needs an allowlist entry, and it scans the history of the commit it checks rather than every branch.

- `.gitleaks.toml`'s one `[allowlist]` now matches whole lines (`regexTarget = "line"`) and allows: a quoted value containing `notasecret` or `fake` (the convention for a test value that looks like a secret), a sha256 keyed by a file path (`release.json`, the lock, plugin manifests), and a quoted UUID. The earlier fixture paths and regexes stay, since the scan covers history. `generic-api-key` still fires on a real-looking key, including one on a line that also names a `fakeX` variable, and every specific rule (AWS, GitHub, Stripe…) is untouched.
- CI's gitleaks step and `pnpm ci:local` pass `--log-opts="--full-history HEAD"`: a local scratch branch no longer fails `ci:local`.
- `.claude/rules/kit/code-quality.md` states the convention.

## How to apply

- Take `.gitleaks.toml`, or merge its regexes into yours (keep your own paths).
- Add `--log-opts="--full-history HEAD"` to the gitleaks command in `.github/workflows/ci.yml`.
- Name new test values that look like secrets with `notasecret` or `fake` inside the value.

## Conflicts to expect

`.gitleaks.toml` if your copy allowlisted its own fixtures: keep your entries beside the new regexes.

## Verify

- `gitleaks git --redact --exit-code 1 --log-opts="--full-history HEAD" .` reports no leaks.
