---
name: rf-security
description: Runs a multi-agent security audit of this codebase with independently verified findings, or re-audits what changed between two refs, using the threat model in docs/THREAT-MODEL.md. Use when asked for a security audit, red-team or pen-test of the code, or to look for data leakage or cross-tenant holes; only when the person asks for an audit. Findings stay outside the repository until fixed.
argument-hint: "[quick|standard|deep] [path | <ref>..<ref>]"
---

# Security audit

> **This app's additions.** If `docs/app/skills/rf-security.md` exists, read it first. It may add steps and narrow this skill, never relax running only when asked, with the mode and the budget agreed first, findings kept outside the repository until fixed, and never deleting anything to make an environment; where it tries to, this skill wins.

**Run it only when the person asks, and agree the mode, the budget and its cost before reconnaissance**
("Choosing a run" below; what to have ready: [guide.md](guide.md)). Docker must be running, and
`docs/THREAT-MODEL.md` must exist and describe this app.

This wraps Cloudflare's security-audit skill, vendored in `upstream/`. Read `upstream/SKILL.md` and follow its
workflow with the overrides below. **Where they differ, this file wins.** Every mechanical step goes through
`tools/audit.mjs` (`node .claude/skills/rf-security/tools/audit.mjs help`); you make the judgement calls.

## Safety overrides (not negotiable)

1. **Never delete, empty, move or "clear" anything to create an environment.** No `rm`, no resetting `HOME`. The
   sandbox container is the clean environment.
2. **The guard hook must be registered**: if `.claude/settings.json` does not name `guard-hook.mjs`, stop and have
   the person add it. From `init` to `finish` it refuses deletes, moves, credential files and writes outside the run
   directory, for you and every subagent. Split up a command it cannot parse; never work around it. Run
   `guard snapshot` before every wave and `guard check` after: a failed check stops the run until you know why.
3. **Target code runs only in the sandbox**: `node <host>/packages/kit-tools/bin/security-sandbox.mjs test --run
   <agent-dir>`. If its `verify` fails, no target code runs, and leads that need it stay `needs_validation`.
4. **Agents read source and write proofs.** They never run pnpm, npm, npx, docker or a repository script on the
   host. The one exception is a check you run yourself, named in the audit plan, on a local dev server whose
   `.dev.vars` holds no credentials, for behaviour that needs workerd or a browser.
5. **Never read `.dev.vars`, `.provision.env` or `~/.rocketflare/config.json`. Never probe a deployed environment**,
   in a validation plan either.
6. **Findings, proofs and reports stay in `~/.rocketflare/security-runs/<repo>/run-<N>`**: never in the repository,
   an issue, a pull request or a commit message. A fix commit describes the behaviour, not the attack.

## Choosing a run

| Ask | Profile | Agent calls | Cost |
|---|---|---|---|
| a quick look, a re-run, a renamed copy | `quick` | 16 | ≈ $35 |
| before a release; what changed on a branch | `standard`, `--diff <base>..HEAD` | 50 | ≈ $110–150 |
| a first audit; auth, tenancy or AI changed a lot | `deep`; run twice, since one run finds about half | 90 | ≈ $200+ |

`audit.mjs budget <profile> [--budget N]` shows the split. `hunters` refuses a plan over it; `--over-budget` only
with the person's agreement.

## The run

```bash
A=".claude/skills/rf-security/tools/audit.mjs"
node $A init standard --diff <ref>..HEAD              # run directory; marks the audit active
node $A host --plugin ../my-plugins:plugins/inbox     # target clone and sandbox image; --plugin only if needed
node $A status                                        # at any time: the phase and the next step
```

**A step that does not install leaves `<file>.next.json` and exits 1, and every other step then refuses.** Fix what
it reported and rerun that step, or set the leftover aside with `discard-next`.

1. **Reconnaissance** (upstream's RECONNAISSANCE.md), given `docs/THREAT-MODEL.md`. Write `architecture.md` in the
   run directory. Agents are `recon-N` and keep notes in `<run>/agents/recon-N/scratch/`, which is how their cost is
   counted. On a diff run, `scope-diff.json` lists the changed files.
2. **Plan wave 1** in `plan.json`: hunters, each `{ id: "hNN-…", subsystem, surface, boundary, paths, classes:
   ["W:Block name", "O:Access control", …] }` (codes: `COMPANIONS` in `tools/lib.mjs`); `{ id, prior: [surface
   prefix] }` for a unit an earlier run deferred; and `excluded` blocks with reasons. Always select
   `DATA-ISOLATION-AND-LIFECYCLE`, `WEB-PROTOCOL-AND-AUTH`, `AI-AND-LLM`, `CLIENT-SIDE`,
   `PROTOCOLS-RPC-AND-MESSAGING` and `SUPPLY-CHAIN-AND-RELEASE`. Then `hunters plan.json`.
3. **Hunt**: `guard snapshot`, one agent per `agents/<id>/prompt.md`, wait, `collect`, `ingest`, `guard check`. Each
   agent runs `check-result` on its `scratch/result.json` before handing back. **Never give a hunter a list of
   suspected bugs.**
4. **Consolidate**: read `candidates.raw.json` and write `decisions.json`: `carried` (a prior record found again),
   `aliases` (the same root cause), `merges`, `leads` (items no hunter produced). Then `consolidate`.
5. **Verify**: one fresh verifier per candidate, **on a different model from the hunters**; `collect`.
6. **Critique**: run the critic, `collect`, `critic <id>`. In standard and deep, hunt what it plans while the budget
   allows: `plan-next`, then `hunters plan.json`, and steps 3 to 5 again. The last critic runs with `--defer`.
7. **Findings**: `findings`, then `cite --all`, and **read every line it prints against its claim**: the checks
   cover shape only, so a made-up finding passes them.
8. **Review** (quick skips it): `review`, launch, `collect`, `apply-review`. A `MATERIAL` line needs a fresh verifier
   before the record stands: `reverify <fingerprint>`, launch, `collect`, `apply-reverify <id>`.
9. **Report**: write `posture.md`, `deviations.md` and `positive-patterns.md` in the run directory, then `report`,
   then `finish`. Give the total cost with the counts.

**Confirmed means proven**: a vitest proof that fails on untouched code, using `request` from
`packages/kit-testkit/src/fixtures/request.ts` and the factories in `packages/kit-testkit/src/fixtures/auth.ts`.
Tests run under Node: a claim about the Workers runtime needs the check in override 4, and one about what a model
does belongs in an eval.

**A model safeguard may stop an agent.** Record it with `block <agent-id>`. Never retry it, reword it or move it to
another model. The run ends `incomplete`: tell the owner.

## After the run

Report the counts, each confirmed finding with its severity, and everything `needs_validation` with the fact that
blocks it. How to read each output file, and the limits of a run: [guide.md](guide.md). State the coverage honestly: a clean run is not proof of no bugs.

The audit does not change source. When a finding is fixed, its proof becomes a permanent regression test: in an app,
an api test under `apps/web/tests/` (a domain's in its `<domain>/api/` folder); in the kit, in the `tests/api/security/` folder of the package it fixes.

## Public report

**Counts only**: no line, title or description of any issue, even after its fix has released. Once the fixes have
released, a person writes an entries file of counts by hand, and `node $A public-report <entries.json> [--out
report.md]` renders it:

```json
{
  "repos": ["my-app"],
  "runs": [{ "date": "2026-01-02", "commit": "abc1234", "scope": "whole repository", "coverage_units": 40, "agent_calls": 90,
             "confirmed": { "high": 1, "medium": 2, "low": 3 }, "fixed_in": ["1.4.0"] }],
  "fixed": [{ "release": "1.4.0", "repo": "my-app", "high": 1, "medium": 2, "low": 3, "hardening": 4 }],
  "contact": "security@example.com"
}
```

`confirmed` is what each run confirmed, and `fixed_in` the releases that fixed it; `fixed` has one entry per
repository and release. `critical` may be added to any count. **Set `contact`**: without it the report names the
kit's address, `security@rocketflare.dev`. `scope` says what was audited, never an issue. It refuses the whole file,
listing every problem, on a field that could describe an issue, an unknown or missing field, or a count with no
fixing release.
