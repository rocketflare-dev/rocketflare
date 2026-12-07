---
breaking: false
migrations: []
areas: [tooling, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Deleting a file now closes its import items, and one `tests-failing` covers a whole failing test in a batch.

- When a `former-kit` close deleted a file, the import items of that file stayed open until a later `next` closed them by rule. A `--nothing` decision on one in the same batch was refused, because the deleted file belonged to two decisions. Now `done` and `done --batch` close every open import item whose file the change deletes, in the same commit, and name them in it. A decision with `"nothing": true` never owns a file that another decision in the batch changes.
- A file the change moves (`git mv`, a `move` or `seam` rung) is not dropped: its import went with it. Such a close used to close the file's import items, though the broken import was still in the file at its new path. An import item now closes with the change only when no file the change keeps still imports its specifier.
- In `done --batch`, every decision a failing kit test was attributed to needed its own `"tests-failing"`. Now one decision's reason covers every decision the same failing test is attributed to. A failing test that no decision with a reason is attributed to still refuses the batch.
- `done --help`, `SKILL.md` and `loop.md` say so.

## How to apply

- Nothing for an app: the replant tooling lives in the kit repository and runs from there.

## Conflicts to expect

- None.

## Verify

- `pnpm test kit-only apps/web/tests/kit-only/replant-loop.test.ts` passes.
