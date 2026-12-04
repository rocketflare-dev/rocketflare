/**
 * The replant's local-settings carry: `apps/web/.dev.vars.example`, merged by key as the tomls are
 * (`mergeKeyed`, dotenv): the keys and values the app added or changed, onto 1.0's file with its
 * new keys (`EMAIL_SENDER` and the rest) and comments. The real `apps/web/.dev.vars` is untracked:
 * the replant reads the copy only through git, so it is never read here, and copying it is an
 * item with the exact steps (the one value that must change is `APP_DATABASE_URL`'s user, which
 * is `rocketflare_app` since the replant). Kit repository only.
 */
import { leftover, mergeKeyed } from './carry-lib.mjs'

export const EXAMPLE = 'apps/web/.dev.vars.example'
export const DEV_VARS = 'apps/web/.dev.vars'

/** The keys a dotenv text assigns (commented lines excluded). */
export const envKeys = text =>
  (text ?? '')
    .split('\n')
    .map(l => /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=/.exec(l)?.[1])
    .filter(Boolean)

export const seam = {
  id: 'dev-vars',
  title: 'apps/web/.dev.vars.example, and the steps for the untracked .dev.vars',
  run(ctx) {
    const writes = []
    const leftovers = []
    const notes = []
    const ours = ctx.old(EXAMPLE)
    const theirs = ctx.now(EXAMPLE)
    const covers = []
    if (ours !== null && theirs !== null) {
      const r = mergeKeyed({ base: ctx.pin(EXAMPLE), ours, theirs }, 'dotenv')
      if (r.text !== theirs) writes.push({ path: EXAMPLE, text: r.text, format: false })
      notes.push(
        `${EXAMPLE}: ${
          [
            r.added.length && `added ${r.added.join(', ')}`,
            r.changed.length && `set ${r.changed.join(', ')}`,
            r.removed.length && `removed ${r.removed.join(', ')}`,
            r.fresh.length && `new in 1.0: ${r.fresh.join(', ')}`,
          ]
            .filter(Boolean)
            .join('; ') || 'nothing of the app’s to apply'
        }`
      )
      for (const c of r.conflicts) {
        leftovers.push(
          leftover(
            `conflict:${c.name}`,
            EXAMPLE,
            `${EXAMPLE} ${c.name}: the app and 1.0 both changed it; kept ${c.kept === 'ours' ? 'the app’s' : '1.0’s'}`,
            `the kit at the pin: ${c.base ?? '(absent)'}\nthe app: ${c.ours ?? '(removed)'}\n1.0: ${c.theirs ?? '(absent)'}`
          )
        )
      }
      const id = ctx.inventoryId(EXAMPLE)
      if (id && r.conflicts.length === 0) covers.push(id)
    }
    const fresh = envKeys(theirs).filter(k => !envKeys(ctx.pin(EXAMPLE)).includes(k))
    leftovers.push(
      leftover(
        'local-dev-vars',
        DEV_VARS,
        `copy the app's untracked ${DEV_VARS} into the worktree by hand (never committed): change APP_DATABASE_URL's user from ${ctx.legacyRole} to rocketflare_app${fresh.length ? `, and add the keys 1.0's example has that it lacks (${fresh.join(', ')})` : ''}`,
        `cp <copy>/${DEV_VARS} <worktree>/${DEV_VARS}`
      )
    )
    return { writes, leftovers, notes, covers }
  },
}
