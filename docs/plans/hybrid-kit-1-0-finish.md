# Rocketflare 1.0: finishing it

Written 2026-12-05, updated 2026-12-06. This is the run-book from "everything is built" (§22 of
`hybrid-kit-1-0.md`) to 1.0.0 and the plugin majors. §22 keeps the state of the branches, the
post-merge routine, the known gaps and the record. Stages 1 to 6 are done and kept as the record;
they speak of sealed packages, patches and `localEdits`, which the simpler model (next section)
replaced. Stage 7 and Stage 8 are written for the simpler model.

Each step names who starts it. **[maintainer]** means the work needs no decision; a fix PR
is merged once its CI is green. **[owner]** means a go-ahead given at that point, not a
standing one. Copies are named by letter, as in `hybrid-kit-1-0-phase-b4.md` Part 1. The
**pilot app** is a real app the owner runs, chosen on 2026-12-05. It is not one of the lettered
copies, and it is not named here.

## Decisions taken (2026-12-05)

- Release **0.52.4** with the mount-middleware back-port before the 1.0 merges.
- The pilot is **the pilot app**. It replaces copies E and B as the first replant. B stays an
  optional second pilot (Stage 5).
- Before 1.0.0, run **read-only inventories of A, D and C** to settle the missing seams
  (Stage 6).

## The simpler model (owner, 2026-12-05; built 2026-12-06)

A maintainability review found the sealed model's machinery (the `kit:own` ladder, patches, the
ownership record, per-member plugin hashes, two plugin shapes) larger than what it protected.
The owner decided to replace it before the tag. The decisions, as built:

1. **No sealing.** An app edits a kit package file directly. `kit:own` (copy-out, patch, eject,
   release), `patches/`, the `ownership` and `overrides` records and "leaving the kit" are gone.
   The guard warns and steers; it never refuses a package edit.
2. **The upgrade merges package files** three ways (base release, the app's file, target
   release). A clean result is written; a conflict keeps the app's file.
3. **Held files are recorded** in `.rocketflare.lock.json` `held: { "<path>": { base, reason } }`.
   The next upgrade merges the file from its recorded base; the entry goes when the file takes a
   release cleanly. `kit:verify` lists held files apart from edited ones; nothing fails on them.
4. **Scaffold keeps its rule:** untouched → replaced; changed → kept, with the kit's diff.
5. **Package tests are opt-in in an app:** `TEST_KIT_PACKAGES=<id>|all pnpm test`.
6. **All of it before the tag,** on three conditions: an attacking review of the new upgrade
   path (A6, done), the freeze sheet revised (C6), the pilot re-cut on the new model (C7).
7. **One plugin shape and one plugin API:** packages on `@rocketflare/kit-sdk`. Tree plugins,
   the legacy barrel and its adapters, the `packages/shared` stubs, the deprecated plugin names
   and the deprecated ledger rows are gone (C1); `PluginContext.actor` is required.
8. **Every plugin converted before the tag** (Track B, done; `sites` compiles and its tests
   load in a 1.0 host, its release later).
9. **The public API is the used set plus a deliberate list** (C2, `docs/KIT-API.md`).
10. **No per-member hashes for plugins:** a plugin declares a `kit` range; `plugin check` checks
    names and runs the plugin's typecheck. `api.json`, manifest `hashes` and `--accept-changed`
    are gone; the kit's ledger and deprecation rule are the one place the promise is enforced.
11. **An upgrade refuses only when it cannot act safely** (a release failing its checks, a dirty
    tree, the tree lock held, an unreadable record or lock). The rest are report items, held
    files first; the report's JSON is the contract with the agent; "done" is the `/rf-upgrade`
    skill's (gate green, every held file with a reason).
12. **Apps still build and promote plugins:** an app's own plugin is a package with no release
    manifest; `pnpm plugin export <id>` promotes it. At replant an app-written tree plugin is
    converted, an edited published plugin becomes the published package plus its edits.

Unchanged: the checks on a fetched release, the ledger and its deprecation rule, the guard's
generated-file tier, the UI lint and the tree lock.

The work ran in three tracks. **A**, the de-seal (#336, then the A6 review's fixes). **B**, the
plugins converted (plugins #58 and #59, commercial #46 to #50). **C**: C1 + C9 one plugin shape
and no assembly cycle (#348), C2 the public surface (#353), C8 the second review's small fixes
(#346), C10 one dev process on `@cloudflare/vite-plugin` (#352), C3 `pnpm kit:regen`, C4 the
replant on the new model, C5 the docs, C6 the freeze sheet (C3 to C6 local on `kit/track-c`).
Left: C7, the pilot re-cut, then the end-to-end proof and the tag (Stage 7).

## The pilot app, measured

- Kit **0.45.0**, `DATABASE_DRIVER = "neon"`, 1,725 tracked files, 9 `localEdits`.
- Plugins: the public `analytics` plugin (3.13.3) and three app-owned tree plugins.
- It is below 0.51.0, so it takes the 0.x upgrader first (Stage 4). `docs/REPLANT.md` does not
  support a pin below 0.51.0. That covers a path never verified so far: a copy that reached
  0.51 through many upgrade hops.
- It covers what E was meant to prove (Neon, the role rename, a staging deploy), and most of
  what B was meant to prove (a public plugin carried in its old shape, and app-owned plugins).
  Its inventory decides whether B is still needed to prove the import rewriter and
  `plugin add` at a new major.

## Stage 1: the 0.52.4 back-port [maintainer → owner releases]

1. Branch `fix/0-52-4` from `main`, and port `0ae40d0c` ("Each mount's middleware runs once on
   its own path") to the 0.x paths: `apps/web/src/api/index.ts`, the public-mounts module,
   the MCP `oauth-router.ts`, the test `apps/web/tests/api/mount-middleware-once.test.ts`, and
   the fragment `docs/upgrades/unreleased/mount-middleware-once.md`.
2. Show the test failing on `main` and passing after the port. Run `pnpm gate`, open the PR, and
   merge once CI is green.
3. **[owner]** `pnpm kit:release 0.52.4`, and tag it.
4. Merge `main` into `kit/1.0-phase-a`, then into `kit/1.0-phase-b` (conflicts take the 1.0
   side), and run §22's post-merge routine. Push, then wait for CI.

Done when: 0.52.4 is tagged, and both integration branches are green with it merged.

## Stage 2: the maintenance branch and the merges [owner]

1. Cut `0.52` from tag `0.52.4` and push it. Record the 0.x maintenance policy (open question
   7) in `docs/CONCEPTS.md` §13. **Decided (owner, 2026-12-05):** 0.52 takes security fixes only
   until every copy is replanted. Recorded in CONCEPTS §13.8 and `kit-maintainer.md`.
2. Merge PR #310 into `main`. Re-target #323 to `main`, then merge it.
3. **[maintainer]** Remove the `rf-phase-a` and `rf-phase-b` worktrees and their branches.
   From here on, kit fixes are ordinary PRs on `main`, and 0.x fixes go to `0.52`.

Done when: `main` is the 1.0 tree, `0.52` exists, and both draft PRs are merged.

## Stage 3: close the replant loop's gaps [maintainer, alongside Stage 4]

The rehearsal's `finish` needed five gate runs. Fix these in `scripts/replant.mjs` and
`.claude/skills/rf-replant/loop.md`, each with a fixture test:

- after each item, run the kit tests that a new patch, a role cell or a changed scaffold route
  brings into the gate;
- stop `localEdits` producing duplicate sealed-edit items;
- stop the false "app added to a kit module" item for a barrel re-export;
- regenerate each unit's `public-functions.json` in a step.

Done when: merged before the pilot's loop starts (Stage 5).

## Stage 4: the pilot app from 0.45.0 to 0.52.4 [owner go-ahead; nothing pushed without a yes]

1. **[owner]** Commit or stash the pilot app's uncommitted files. The upgrader and replant
   `check` both need a clean tree.
2. Read-only: `node scripts/replant.mjs inventory <app> --plugin-source <plugins checkout>`.
   Show the owner the table: own files, edited kit files, sealed edits by package, and the
   three app-owned plugins.
3. On a branch in the app, run `/rf-upgrade` to 0.52.4: plan, `--apply`, the manual decisions,
   then the app's gate. Fix each upgrader defect in the kit (on `0.52`; also on `main` if the
   1.0 upgrader shares it), with a fragment.
4. No deploy (the owner, 2026-12-05): the pilot works locally. The replant starts from the
   upgrade branch, against the local development database.

Done when: the app's gate is green on 0.52.4. **Done 2026-12-05**: seven local commits on the
app's upgrade branch, its gate green, `db:generate` and `db:check` clean. The faults it found
in the kit's tooling were triaged against the 1.0 tooling: those 1.0 shares are fixed on
`kit/1.0-phase-b`; those only the 0.x upgrader has are not fixed, since every remaining copy is
on 0.51.4 or later and reaches 1.0 by replanting.

## Stage 5: replant the pilot app [owner go-ahead; no production database touched without a further yes]

Follow `docs/REPLANT.md`, the `rf-replant` skill and `docs/replant/database.md`.

1. From a workbench clone of the kit at `main`: `check`, then `/rf-replant <app>`. Phases 0 to
   3 run as plans, then `--apply`. Then the loop item by item (analytics, the three app-owned
   plugins, any own code in kit folders), then `finish`.
2. The database, locally (the owner, 2026-12-05: no deploy, no production branch for the
   pilot): parity before, the role rename (open
   question 14), `db:generate`, `db-check`, migrate, parity after, then a rollback test. Check
   what was never verified: whether Neon's owner role may rename a role, how a branch inherits
   roles, and `TENANT_SCOPE_MODE=enforce` if the app runs it.
3. Run the app locally and use it (`pnpm dev`), every plugin included. The hand-over
   (`refresh --apply`, `git merge -s ours main`), a staging deploy and production wait for
   the owner's word. The Neon checks (owner role renaming a role, branch inheritance) stay
   unverified until a copy is replanted against a real Neon branch.

- A finding that is the kit's fault is fixed by a PR on `main`, with a fragment.
- If the inventory shows the import rewriter or `plugin add` at a new major left unproven, B
  is replanted as a second pilot before Stage 7.

Done when: B4 §7.4 acceptance passes; parity before equals parity after; the rollback was
tried; the app's gate is green on 1.0; it runs locally with every plugin working.

## Stage 6: seams from the heavy copies [maintainer → owner decides]

1. Run `replant.mjs inventory` on A, D and C, with `--plugin-source`. This is read-only.
2. Group their sealed edits by package (B4 Part 9.3). For each group, recommend one of: a 1.0
   seam, or a patch that stays. This always includes the two known gaps: the
   whole sign-in frame, and app columns on kit tables.
3. **[owner]** Makes the calls. **[maintainer]** Builds the 1.0 seams as PRs on `main`, each
   with a conformance test and `pnpm kit:ledger`.

**As built (2026-12-05, branch `kit/1.0-pilot-fixes`, one PR).** All nine copies were
inventoried (read-only; the per-copy report stays outside the repository). The owner picked
four seams for 1.0; each landed with tests, ledger rows and a fragment:

- the email-domain fence, `ALLOWED_EMAIL_DOMAINS` (every sign-in path, invitations, plugin
  identity, API keys and MCP at use);
- `RequestCtx.startAgentRun` (the kit run route's gates, the `dependsOn` edge, a per-person
  idempotency key, no key on an exclusive agent; upload targets now run as their unit);
- the sign-in frame slot, `KitBrand.AuthFrame` and `authHeaderTagline`;
- the eval harness hooks.

An attacking review of the first two found no high or medium bypass; its six low findings
and one test gap are fixed. Also landed: the app's own telemetry seam (`Platform.telemetry`,
`openDatabase({ instrument })`), which removes the pilot's two patches; package tests that
pass in a patched copy (the pilot's K13); eight kit bugs found in the field (the provisioner
wrote the account id as a Hyperdrive id on a failed create); every pilot replant finding and
seven inventory defects.

Also picked by the owner and landed the same day, after a review of the brief found them missing:
`ModelCallOptions` (`privacy: 'strict'`, `requireConfigured`, `temperature`) and a one-shot,
budgeted and traced `ctx.ai.structured` for units.

**Decided (owner, 2026-12-05): there is no 1.1 list.** 1.0 is not released, so what the owner
chose is 1.0 work, built on parallel branches and merged into `kit/1.0-final`: the `rateLimit` middleware, `Tool.label` and
`promptHint`, `isUniqueViolation`, kit-sdk's email layout, unit `notificationLinks`,
`RequireGuard.fallback` and `NavGuard` `any`, `feature` on scheduled tasks; worker secrets
declared by an app or a domain, extending a kit skill from the app, lazy UI extension components,
unit chat CUSTOM-event cards; image content blocks; a `validate()` message that names the failing
fields; and the upgrader fixes (`--repo`, unknown flags passed on, the commit compare, report
noise, patch-versus-minor). What cannot happen before the plugin majors goes **with the plugin
majors (Stage 8)**: the 7 deprecated ledger rows, the 24 deprecated plugin-API adapters (and the
82 stubs), and `actor` plus `AgentToolContext`'s `contracts`, `platform`, `units` becoming
required. Everything else once proposed for 1.1 is dropped: the rest of B4 Part 9.3's later
candidates, the B2 Part 8 list (partial eject, the `requires` skip, `kit:verify --online`,
registry-key diffs, three-way scaffold help, the demotion signal, the kit-agents removal), plugin
signing, and open question 8 (how unseen apps report what they patch).

A session open across a replant or the 0.x → 1.0 merge keeps the hook paths it loaded
(`scripts/kit-guard.mjs`), so its Stop hook fails until the session restarts or `/hooks`
reloads it. The replant's `finish` and the upgrade report should say so.

## Stage 7: the freeze sheet, then 1.0.0 [owner]

1. **[maintainer]** The freeze sheet, `hybrid-kit-1-0-freeze.md`: what 1.x promises not to
   break, with a real example of each format. Revised for the simpler model on 2026-12-06 (C6).
2. **[maintainer]** C7: the pilot re-cut on the new model. Its package edits stay edits, its
   ownership record is dropped, its plugins are carried per decision 12. Never named publicly.
3. **[maintainer]** The end-to-end proof: a renamed scratch copy, one edited package file and
   one edited page, upgraded across a real release with `kit:upgrade`.
4. **[maintainer]** Every plugin re-proved on `main` (plugin CI does it per pull request).
5. **[owner]** Reviews the freeze sheet and gives the go.
6. Release:
   - `pnpm kit:release 1.0.0`, then `node packages/kit-tools/bin/upgrade.mjs --verify-release .`;
   - the fragments in `docs/upgrades/unreleased/` become the 1.0.0 note, a guide to what
     changed (the freeze sheet's §4 groups them);
   - `install.sh`: until the tag the website's copy clones the `0.52` branch; **at the tag it
     switches to the newest release tag** (`--branch <tag>`, found with `git ls-remote --tags`),
     and the 0.x `scripts/` fallback goes;
   - a PR to the website;
   - **[owner]** tags the release.

## Stage 8: after 1.0.0

1. **[owner]** Releases the plugin majors: the public plugins at 4.0.0, `sso` 1.0.0, then
   `sites` 1.0.0 after its own public API design. Then `.github/ci-plugins.json` and the plugin
   repositories' CI legs move from kit `main` to the newest release. Old majors keep a branch for
   security fixes and keep working on kit 0.52.x at their existing tags.
2. The remaining copies replant one at a time: E, G, B, F, I, H, A, D, C.
3. Agreed follow-ups, none blocking: path filters on CI; a pooler in front of the test Postgres;
   an agent run's 65 queries; `KIT.md` under 200 lines; the `@cloudflare/vite-plugin` v2 move
   after its GA (a 1.x scaffold and tooling change; nothing frozen names a toml or `wrangler`).

## Small decisions (none blocking; recommendations from §22)

- When both database roles already exist, the rename changes nothing and warns. Keep this.
- A namespace import of a split module becomes an item for a person. Keep this.
- The upgrade report lists `.npmrc`, `pnpm-workspace.yaml` and tool configs among "files that
  run code". Keep this until a real report shows the list is noisy.
