/**
 * Known 0.x edits that a 1.0 API already does, as data: the ladder's first rung (obsolete) by
 * purpose, where comparing lines cannot see it. The line count (`obsoleteEvidence`) finds an edit
 * whose lines 1.0 also has; it misses an edit 1.0 made obsolete with an API of a different shape
 * (the pilot's FormData patch to the CLI's `api.ts`, which 1.0's client does with `upload`). Each entry names the 0.x file, a sign in the lines the copy ADDED, and the 1.0 API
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
    use: "the CLI client's `upload(target, file)` against an upload target (a plugin's `uploadTargets` entry), on the `ApiClient` every command receives (packages/kit-cli/src/api.ts)",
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
    use: "1.x's sign-in sends the client secret itself (packages/kit-core/src/identity/sign-in/)",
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

/**
 * Known 0.x code that 1.0 carries on but names or checks differently: a note the item shows ("1.0
 * changed: …") wherever the copy's text holds the sign. Each entry names a sign in the copy's
 * text (the lines an edit added, or the whole text of a test or own file), what 1.0 does instead,
 * and the porting note that says how to apply it.
 */
export const KNOWN_CHANGES = Object.freeze([
  {
    id: 'email-domain-admission',
    sign: /\bdomain_not_allowed\b|\bhd\b\s*[:=]|['"]hd['"]|hostedDomain|ALLOWED_EMAIL_DOMAINS|allowedEmailDomains/,
    note: "1.x has the email-domain fence itself (`ALLOWED_EMAIL_DOMAINS`): its refusal reason is `email_domain_not_allowed` (the copy's `domain_not_allowed`: rename it in the app's code, its sign-in page's messages and its tests), and a Google sign-in is refused unless the id_token's `hd` claim is a listed domain, beyond the email's (a test fake of Google's profile adds `hd`, `hostedDomain`, for an admitted person). The 1.x porting note: docs/upgrades/1.0.0.md, \"email-domain-admission\"",
    from: 'a rehearsal on a copy with app-owned plugins: its own domain fence and refusal reason',
  },
])

/** The known 1.0 changes `text` (an edit's added lines, or a file's text) runs into: `[{ id, note }]`. */
export function knownChanges(text, table = KNOWN_CHANGES) {
  if (!text) return []
  return table.filter(e => e.sign.test(text)).map(({ id, note }) => ({ id, note }))
}
