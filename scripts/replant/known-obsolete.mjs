/**
 * Known 0.x edits that a 1.0 API already does, as data: the ladder's first rung (obsolete) by
 * purpose, where comparing lines cannot see it. The line count (`obsoleteEvidence`) finds an edit
 * whose lines 1.0 also has; it misses an edit 1.0 made obsolete with an API of a different shape
 * (the pilot's FormData patch to the CLI's `api.ts`, which 1.0's client does with `upload` and
 * `postForm`). Each entry names the 0.x file, a sign in the lines the copy ADDED, and the 1.0 API
 * that replaces the edit; `next` shows a match as "obsolete: use …" on the ladder.
 *
 * A new entry comes from a replant or a rehearsal that found one: the 0.x path, the added-line
 * sign, and the 1.0 API, with where the finding came from. Kit repository only (`kitOnly`).
 */

export const KNOWN_OBSOLETE = Object.freeze([
  {
    id: 'cli-form-upload',
    path: /^apps\/cli\/src\/api\.ts$/,
    added: /\bFormData\b|multipart\/form-data/,
    use: "the CLI client's `upload(target, file)` (an upload target) or `postForm(path, form)` (a plugin's own upload route), on the `ApiClient` every command receives (packages/kit-cli/src/api.ts)",
    from: 'the pilot replant: a FormData upload added to the 0.x API client',
  },
  {
    id: 'neon-organisation',
    path: /(?:^|\/)provision\/(?:neon|lib|index)\b|provision\.ts$/,
    added: /\borg_id\b|\borgId\b|organi[sz]ation/i,
    use: '`pnpm provision` names the Neon organisation itself (`NeonClient.orgId()`, `NEON_ORG_ID` when a key sees several)',
    from: 'the B4 survey: seven copies made the same organisation-scoped projects fix',
  },
  {
    id: 'oidc-secret-in-body',
    path: /(?:^|\/)auth\/(?:.*\/)?(?:google|microsoft|oidc|providers?)[^/]*\.ts$/,
    added: /client_secret/,
    use: "1.0's sign-in sends the client secret itself (packages/kit-core/src/identity/sign-in/)",
    from: 'the first B4 rehearsal: the google provider edit',
  },
])

/** The lines a unified diff adds, without the `+` (the `+++` header excluded). */
export function addedLines(diffText) {
  return (diffText ?? '')
    .split('\n')
    .filter(l => l.startsWith('+') && !l.startsWith('+++'))
    .map(l => l.slice(1))
}

/**
 * The known 1.0 replacements for an edit: the entries whose 0.x path matches `oldPath` and whose
 * sign is among the lines `diffText` adds. `[{ id, use, from }]`, empty when none.
 */
export function knownObsolete(oldPath, diffText, table = KNOWN_OBSOLETE) {
  const added = addedLines(diffText).join('\n')
  if (!oldPath || !added) return []
  return table
    .filter(e => e.path.test(oldPath) && e.added.test(added))
    .map(({ id, use, from }) => ({ id, use, from }))
}
