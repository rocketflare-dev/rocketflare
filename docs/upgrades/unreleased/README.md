# Pending porting-note fragments (kit repository only)

One file per pull request that changes behaviour: `<slug>.md`, a short kebab-case name (the branch
topic). `pnpm kit:release <version>` folds every fragment here, and `../unreleased.md` when it has
entries, into `../X.Y.Z.md`, then deletes them. The shape and the merge rules are in `../README.md`
("Writing one"). This directory is `kitOnly`: a copy never has it.

```markdown
---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

One standalone summary sentence of ≤ 40 words.

- One bullet per change, one line each.

## How to apply

- Imperative, self-contained steps, unnumbered: the release numbers them.

## Conflicts to expect

None.

## Verify

- `pnpm test config apps/web/tests/config/example.test.ts` passes.
- `pnpm gate` passes.
```

## `exports`: a change to a public export

The kit's exports are ledgered (`docs/ledger/<package>.json`, `CONTRIBUTING.md` "The ledger"),
and `release-check --unreleased` (CI) and `pnpm kit:release` diff this tree's ledger against the
one released at the last tag (`git show <tag>:docs/ledger/…`; nothing else is stored). Within a
major, a public row may be:

- **added**: free, nothing to declare;
- **deprecated**: a `@deprecated` tag on the declaration or the member, opening with `Use X.`
  (the replacement) or `No replacement: …`. Nothing to declare: the diff finds it and the release
  lists it. Its age is the first released ledger that carries it, never a version in the text;
- **changed** (its hash moved): declared `compatible` (every caller still compiles and behaves:
  an optional member or parameter added to an input, a parameter widened, a return narrowed) or
  `breaking`;
- **removed**, or moved to kit-internal: declared `removed`.

`breaking` and `removed` pass only for a row deprecated in the RELEASED ledger at the last tag,
and ship only in a release at least one minor after the first release that carried the
deprecation (a major release lifts the age, never the declaration). `breaking` with `member`
is the same for one deprecated member (an optional field made required, a deprecated member
deleted). Either needs `breaking: true`, and so an `app_steps` entry. Kit-internal rows are
listed and free. A declaration on one key covers the same declaration re-exported under another.

```yaml
exports:
  - row: kit-sdk/./ai#AgentToolContext
    change: compatible
  - row: kit-testkit/./integration#dispatchScheduled
    change: removed
```

`pnpm kit:ledger --diff` shows what the rule will see: per package, the rows added, removed,
changed (with the refs that changed, resolved through their declarations, and how many rows name
a changed type) and newly deprecated. **The baseline**: the rule starts with the first release
that ships a ledger (1.0.0). Against a tag with no ledger (every 0.x release) `--diff` says so and
nothing is enforced, so the fragments written before it carry no `exports` and need none.
