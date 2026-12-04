---
breaking: false
migrations: []
areas: [config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin check`'s `role-name` warning now counts `owner`, `admin`, `member` and `support` only where the code around them is about a role, and a manifest may record an exception with a one-line reason.

- Before, any comparison with one of the words, and any list of two of them, warned, so a plugin's own values (an audience label in a contract, a stored measure name) warned for ever.
- Now `roleUses` (`packages/kit-tools/src/plugins/plugin-shape.mjs`) counts a word when the other side of its comparison, another argument of its call, the receiver of `.includes`, or the property or variable it is bound to mentions `role`, and an SQL template naming a role column.
- A use the rule still misreads is declared once: `"shapeExceptions": [{ "rule": "role-name", "file": "<path>", "reason": "<one line>" }]`. `plugin check` shows the reason as a note in place of the warning, and warns when an entry excuses nothing. A malformed entry fails like any manifest field. An older kit ignores the key.
- Warnings only; the exit code is unchanged.

## How to apply

Take `packages/kit-tools/src/plugins/plugin-shape.mjs`, `packages/kit-tools/src/plugins/plugin-shape.d.mts`, `packages/kit-tools/src/plugins/internal/plugin-lib.mjs` (`shapeExceptionProblems` in `pluginManifestProblems`) and `packages/kit-tools/bin/plugin.mjs` (`checkShape`).

## Conflicts to expect

None expected: the files are kit tooling a copy does not edit.

## Verify

`pnpm plugin check` gives no `role-name` warning for `z.object({ audience: z.enum(['member', 'admin']) })`, and still gives one for `m.role === 'admin'`.
