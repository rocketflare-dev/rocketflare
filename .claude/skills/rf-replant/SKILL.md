---
name: rf-replant
description: Moves a 0.x app onto kit 1.x, from a checkout of the kit at 1.19.0, the last release that carries the replant. Use when a 0.x app's upgrade refuses a 1.x release, or someone asks to replant, cross to 1.x, or resume a replant.
argument-hint: "<path to the 0.x app>"
---

# /rf-replant: a 0.x app onto 1.x

The replant's tool, guide and steps are frozen at kit **1.19.0**. This checkout has none of them: never
rebuild a step from memory, and never run the replant from a later release.

1. **Get the kit at 1.19.0**, in a folder of its own beside the app (reuse one that is there):

   ```bash
   git clone --branch 1.19.0 <the kit's repository> kit-1.19.0
   cd kit-1.19.0 && pnpm install
   node scripts/replant.mjs check $ARGUMENTS
   ```

   `check` writes nothing. Relay what it refuses, with the way out it names.
2. **Have the person read `docs/REPLANT.md` there**, then open Claude Code in that folder and run
   `/rf-replant $ARGUMENTS`. That release's skill holds every step. A replant already under way is resumed
   from the same folder.
3. **Leave `--to` out**: the app lands on 1.19.0.
4. **Once the replant is finished and merged**, the app takes later releases with `/rf-upgrade`, like any
   other 1.x app.
