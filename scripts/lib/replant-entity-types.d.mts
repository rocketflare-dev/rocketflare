/** Types for `replant-entity-types.mjs` (no `allowJs`); `apps/web/tests/kit-only/replant-entity-types.test.ts` typechecks against this. */
export const BARE_ENTITY_TYPE_RE: RegExp
export const PREFIXED_ENTITY_TYPE_RE: RegExp
export function renameEntityTypesSql(renames: readonly { from: string; to: string }[]): string
