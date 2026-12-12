---
breaking: false
migrations: []
areas: [cli, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

`pnpm plugin add packages/plugin-<id>` on an installed app-owned package now also re-writes any barrel whose bytes are not what the barrel writer would write, and says what it changed. `plugin convert` no longer leaves a barrel a formatter then re-lays.

- kit-tools `plugins/internal/plugin-lib.mjs`: `normaliseBarrel(text, kind)`. Every plugin line comes out and goes back where `addBarrelLine` puts it, with the tuple sorted, no run of blank lines and one newline at the end. A barrel the writer wrote comes back byte-identical (each of the six real barrels is checked). The lines are re-laid as they are; nothing is re-pointed.
- kit-tools `plugins/package/plugin-package.mjs`: the rewire plan (`Rewire plugin <id>`) passes every barrel through `normaliseBarrel` after re-wiring the package's line. A barrel that differs is written, with a note such as `apps/web/src/plugins/schema.ts: re-written as the barrel writer writes it (1 blank line removed)`. A correct barrel is still a no-op ("nothing to write"), and a published plugin is still refused as `installed`.
- kit-tools `plugins/convert/plan.mjs`: a barrel line re-pointed from the tree's relative path to the package's name is then laid out by `normaliseBarrel`. Before, the line was re-pointed in place. When the package name sorted before an installed package's line, Biome moved it up and left a blank line after the header comment, which the writer never writes. The replant's plugin step runs `plugin convert` on an app's own plugin, and this is where planted apps got that line.
- Docs: `docs/CONCEPTS.md` §16 (the app's own plugin package) and `.claude/rules/kit/plugin-server.md`.

## How to apply

- An app planted by the replant (or converted with `plugin convert`) whose barrels have a blank line after the header comment: run `pnpm plugin add packages/plugin-<id>` for one of its own packages, read the notes, then run it again with `--apply`. Nothing else is written.
- An app with no app-owned package: nothing to do.

## Conflicts to expect

None: kit-tools' files are the kit's.

## Verify

- `pnpm test config packages/kit-tools/tests/config/plugin-lib.test.ts packages/kit-tools/tests/config/plugin-package-commands.test.ts packages/kit-tools/tests/config/plugin-convert.test.ts` passes.
- `pnpm gate` passes.
