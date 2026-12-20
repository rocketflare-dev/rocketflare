# Security audit

`/rf-security` is a multi-agent security review of this codebase. Some agents look for holes, others check each
candidate from scratch, and a finding is confirmed only when a test proves it on untouched code. It works from
`docs/THREAT-MODEL.md`.

To report a vulnerability, follow [`SECURITY.md`](../SECURITY.md). Do not open an issue.

It is built on Cloudflare's [security-audit skill](https://github.com/cloudflare/security-audit-skill) (MIT),
vendored in `.claude/skills/rf-security/upstream/`.

## Before you run it

- **Docker** is running. Without it, no target code runs
- **A budget is agreed.** An agent call costs about $2.00 to $2.50 at API prices. The skill asks first, and a coding
  agent never starts an audit on its own
- **`docs/THREAT-MODEL.md` describes your app.** The audit will not start without the file, and reads whatever
  it says

## Modes

| Mode | Agent calls | Cost | When |
|---|---|---|---|
| `quick` | 16 | about $35 | a first look, a re-run, a renamed copy |
| `standard` | 50 | about $110 to $150 | before a release, over what changed |
| `deep` | 90 | $200 or more | a first audit, or after large changes to auth, tenancy or AI |

```text
/rf-security quick
/rf-security standard 1.4.0..HEAD          # the files changed between two refs, and what reaches them
/rf-security standard apps/web/src/api     # one directory
/rf-security deep
```

`node .claude/skills/rf-security/tools/audit.mjs budget <mode>` prints how a budget is split, and `--budget N`
changes it.

## How it works

1. **Reconnaissance** maps the whole system against the threat model, whatever the scope
2. **Hunters** each take one narrow unit and report candidates. None sees another's results
3. **Verifiers**, on a different model, reject each candidate, confirm it with a failing vitest proof, or mark it
   `needs_validation` with the fact that blocks it
4. **A critic** names what nobody looked at. In `standard` and `deep` that starts another wave, within the budget
5. **Reviewers** challenge each confirmed record. One they change materially goes to a fresh verifier
6. **The report** is written, with the measured cost

## Where the results go

Everything stays in `~/.rocketflare/security-runs/<app>/run-N/`, outside the repository.

- **Never put a finding in an issue, a pull request or a commit message.** Until the fix is released it is a recipe
  against every deployment. A fix's commit describes the behaviour, not the attack
- When a finding is fixed, its proof becomes a regression test named for the behaviour: in `tests/api/security/` of
  the kit package that holds the fix, or under `apps/web/tests/api/` for the app's own code

## The sandbox and the guard

Proofs run only in the container that `pnpm security:sandbox` builds (`apps/web/docker-compose.security.yml`). It
holds one git ref and no untracked file, its own Postgres, a read-only filesystem and no route out.
`security:sandbox verify` proves that before a run; if it fails, no target code runs.

On the host, agents never run pnpm, npm, npx, docker or a repository script, never read `.dev.vars`,
`.provision.env` or the CLI's config, and never send traffic to a deployment. During an audit a `PreToolUse` hook
(`.claude/skills/rf-security/tools/guard-hook.mjs`) refuses deletes, moves, credential files and writes outside the
run directory. The run stops if anything outside that directory changed.

## Reading the outputs

| File | What it is |
|---|---|
| `REPORT.md` | start here: posture, findings by severity, hardening, coverage, cost |
| `FINDINGS-DETAIL.md` | each confirmed finding: trace, cause, reproduction, fix, proof |
| `NEEDS-VALIDATION.md` | each unresolved candidate and the fact that blocks it |
| `coverage-ledger.json` | what was hunted and checked, and what was deferred |
| `findings.json`, `usage.json`, `run-metadata.json` | the records, the tokens and cost, the scope and status |

Fix the confirmed findings by severity. A `needs_validation` item is not cleared: a person settles it, often with a
check in workerd or a browser. An `incomplete` run had a candidate a model safeguard would not verify.

## Publishing a report

**Publish counts only**, and only after the fixes are released: how many issues each run confirmed, by severity,
and which release fixed them. Never describe a finding or a hardening change, even a fixed one.
`audit.mjs public-report` renders the counts from a file a person writes, and refuses any field that could
describe an issue. The format: `.claude/skills/rf-security/SKILL.md`.

## Limits

- **One run finds about half of what is there.** Run `deep` twice. A clean area is not proof that it has no bugs
- Proofs run under Node against the real API and Postgres, not under workerd: check runtime-specific behaviour on
  a local dev server
- Whether a real model falls for an injected instruction is an eval's question (`docs/EVALS.md`)
- It reads code. Deployed configuration, Cloudflare account settings and secrets are out of scope

## Cadence

Nothing starts an audit for you: put these in your release checklist.

- **Before a release** that touches authentication, tenancy, row-level security, the identity or plugin seams, or
  the tools given to a model: `/rf-security standard <previous release>..HEAD`. In the kit repository,
  `pnpm kit:release` prints a reminder
- **Quarterly**: `deep`, over the whole codebase with your plugins installed
