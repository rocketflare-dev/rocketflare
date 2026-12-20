# Security audit: before, after and how often

For the person who runs `/rf-security`. The modes, the procedure and the safety rules are in [SKILL.md](SKILL.md). To
report a vulnerability, follow `SECURITY.md`; do not open an issue.

It is built on Cloudflare's [security-audit skill](https://github.com/cloudflare/security-audit-skill) (MIT), vendored
in `upstream/`.

## Before you run it

- **Docker** is running. Without it, no target code runs
- **A budget is agreed.** An agent call costs about $2.00 to $2.50 at API prices. The skill asks first, and a coding
  agent never starts an audit on its own
- **`docs/THREAT-MODEL.md` describes your app.** The audit will not start without the file, and reads whatever it says

```text
/rf-security quick
/rf-security standard 1.4.0..HEAD          # the files changed between two refs, and what reaches them
/rf-security standard apps/web/src/api     # one directory
/rf-security deep
```

## Reading the outputs

Everything is in `~/.rocketflare/security-runs/<app>/run-N/`, outside the repository. **Never put a finding in an issue,
a pull request or a commit message**: until the fix is released it is a recipe against every deployment.

| File | What it is |
|---|---|
| `REPORT.md` | start here: posture, findings by severity, hardening, coverage, cost |
| `FINDINGS-DETAIL.md` | each confirmed finding: trace, cause, reproduction, fix, proof |
| `NEEDS-VALIDATION.md` | each unresolved candidate and the fact that blocks it |
| `coverage-ledger.json` | what was hunted and checked, and what was deferred |
| `findings.json`, `usage.json`, `run-metadata.json` | the records, the tokens and cost, the scope and status |

Fix the confirmed findings by severity. A `needs_validation` item is not cleared: a person settles it, often with a
check in workerd or a browser. An `incomplete` run had a candidate a model safeguard would not verify.

## Limits

- **One run finds about half of what is there.** Run `deep` twice. A clean area is not proof that it has no bugs
- Proofs run under Node against the real API and Postgres, not under workerd: check runtime-specific behaviour on a
  local dev server
- Whether a real model falls for an injected instruction is an eval's question (`/rf-evals`)
- It reads code. Deployed configuration, Cloudflare account settings and secrets are out of scope
- The guard hook binds Claude Code in this checkout only

## Cadence

Nothing starts an audit for you: put these in your release checklist.

- **Before a release** that touches authentication, tenancy, row-level security, the identity or plugin seams, or the
  tools given to a model: `/rf-security standard <previous release>..HEAD`
- **Quarterly**: `deep`, over the whole codebase with your plugins installed
