/** Kit-internal: see test-db-history.mjs. */
export function historyDiverges(
  applied: number[],
  journal: { tag: string; when: number }[]
): { at: number; why: string } | null
