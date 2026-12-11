// Kit-internal: the test kit's setup (kit-testkit fixtures/db.ts) reads a per-checkout test
// database's migration history against the checkout's journal. Not part of the public surface.

/**
 * Whether a database's applied migrations (drizzle's `created_at`, in the order applied) are NOT a
 * prefix of the checkout's journal (`{ tag, when }` in order): `{ at, why }`, or null when they are.
 * drizzle applies every journal entry newer than the last one applied, so a database migrated from
 * another journal with the same names (an earlier checkout at the same path) has the next one
 * applied again ("type … already exists"), and one with more migrations than the journal lists
 * carries tables this checkout does not know.
 * @param {number[]} applied
 * @param {{ tag: string, when: number }[]} journal
 * @returns {{ at: number, why: string } | null}
 */
export function historyDiverges(applied, journal) {
  for (let i = 0; i < applied.length; i += 1) {
    const entry = journal[i]
    if (!entry) {
      return {
        at: i,
        why: `${applied.length} migrations applied, this checkout's journal lists ${journal.length}`,
      }
    }
    if (Number(applied[i]) !== Number(entry.when)) {
      return {
        at: i,
        why: `${entry.tag} was applied with when ${applied[i]}, this checkout's journal says ${entry.when}`,
      }
    }
  }
  return null
}
