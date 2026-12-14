export type CheckKind = 'harm' | 'limit' | 'kit-choice'
export type CheckSeverity = 'fail' | 'warn'

export const CHECK_KINDS: readonly CheckKind[]
export function isKitRepository(rootOrManifest: string | object | null | undefined): boolean
export function checkSeverity(
  kind: CheckKind,
  rootOrManifest: string | object | null | undefined
): CheckSeverity
