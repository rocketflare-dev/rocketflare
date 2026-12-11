/**
 * The replant's CI and deploy carry: `.github/workflows/`. These files run code with the
 * repository's secrets, so nothing is merged silently. A kit workflow the app edited is taken
 * whole only when the kit's side did not change from the pin to 1.0; otherwise it is an item with
 * both diffs (the app's edit, and what 1.0 changed). A kit workflow the app deleted is an item
 * (1.0 planted it again). The app's own workflows are own files (carried by the own-files seam);
 * one that runs a `scripts/` file 1.0 does not have is an item here. Kit repository only.
 */
import { leftover, sameText, unifiedDiff } from './carry-lib.mjs'

export const WORKFLOWS = '.github/workflows/'

export const seam = {
  id: 'ci',
  title: 'the CI and deploy workflows',
  run(ctx) {
    const writes = []
    const leftovers = []
    const notes = []
    const covers = []
    const kitFlows = ctx.pinPaths().filter(p => p.startsWith(WORKFLOWS) && !ctx.isKitOnly(p))
    for (const p of kitFlows) {
      const ours = ctx.old(p)
      const base = ctx.pin(p)
      const theirs = ctx.now(p)
      const id = ctx.inventoryId(p)
      if (ours === null) {
        if (theirs !== null) {
          leftovers.push(
            leftover(
              `deleted:${p}`,
              p,
              `${p}: the app deleted this kit workflow and 1.x planted it again: delete it again if the app does not run it`
            )
          )
        }
        continue
      }
      if (sameText(ours, base)) continue
      if (theirs === null) {
        leftovers.push(
          leftover(
            p,
            p,
            `${p}: the app edited this kit workflow and 1.x no longer has it`,
            unifiedDiff(base, ours, { from: 'the kit at the pin', to: 'the app' }),
            { inventory: id }
          )
        )
        continue
      }
      if (sameText(base, theirs)) {
        writes.push({ path: p, text: ours, format: false })
        notes.push(`${p}: the app's, taken whole (the kit's side is unchanged since the pin)`)
        if (id) covers.push(id)
        continue
      }
      leftovers.push(
        leftover(
          p,
          p,
          `${p}: the app edited it and 1.x changed it too: re-apply the app's edit by hand (workflows run with the repository's secrets, so they are never merged by the tooling)`,
          [
            unifiedDiff(base, ours, { from: 'the kit at the pin', to: 'the app' }),
            unifiedDiff(base, theirs, { from: 'the kit at the pin', to: '1.x' }),
          ].join('\n'),
          { inventory: id }
        )
      )
    }
    for (const p of ctx.oldPaths()) {
      if (!p.startsWith(WORKFLOWS) || !ctx.isOwn(p)) continue
      const missing = [...(ctx.old(p) ?? '').matchAll(/\b(scripts\/[\w./-]+\.(?:[cm]?[jt]s|sh))/g)]
        .map(m => m[1])
        .filter(s => !ctx.nowExists(s) && !ctx.isOwn(s))
      if (missing.length) {
        leftovers.push(
          leftover(
            `own:${p}`,
            p,
            `${p} (the app's own workflow) runs ${[...new Set(missing)].join(', ')}, which 1.x does not have: point it at 1.x's command`
          )
        )
      }
    }
    if (notes.length === 0) notes.push('no kit workflow carried')
    return { writes, leftovers, notes, covers }
  },
}
