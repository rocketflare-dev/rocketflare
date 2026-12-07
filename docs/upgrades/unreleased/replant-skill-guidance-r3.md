---
breaking: false
migrations: []
areas: [docs, tooling]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

The rf-replant skill's guidance now matches its commands, and it no longer contradicts itself where two rehearsals found it did.

- loop.md runs a test against the shared test server on the app's test port, which any full `pnpm test` starts or reuses. It used to say `pnpm test:db:up`, which fails when another checkout's containers hold the port. `done`'s refusal says the same.
- `TEST_KIT_PACKAGES` names a package's folder, so an installed plugin's tests take `plugin-<id>`.
- The whole-tree `pnpm plugin check` after a changed signature is the main loop's job, once the sub-agent working the package returns. The sub-agent's brief leaves the importers alone.
- A replay of decisions already made may be one large batch. Judgement made now stays small.
- New hints: `import.meta.env` in a package with no Vite types, proving a self-path re-count without running a script that writes, and taking 1.0's test whole with the app's additions in a `<name>.app.test.ts`.
- An app-owned plugin package may depend on `@rocketflare/shared`. That is the rule the boundary lint and `plugin check` apply. A published plugin may not.
- `check` and `plant` take `--main <branch>`. `inventory` does not, and reads the app checkout's HEAD.
- A 0.x plugin's manifest in the app is `apps/web/src/plugins/<id>/plugin.json`. rf-plugin's line on converting a plugin copied as files says so too.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository. In rf-plugin, only one sentence changed.

## Conflicts to expect

- An app that edited `.claude/skills/rf-plugin/SKILL.md` near "A plugin copied as files" gets a three-way merge there.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
