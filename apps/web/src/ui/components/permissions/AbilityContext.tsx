/**
 * CASL on the client. The server packs the active tenant's rules into `/auth/session`
 * (`permissions`, `packRules`); this unpacks them into a typed `AppAbility`. Only the wire
 * format and `@casl/ability` are used here — the role → grant MATRIX lives in `src/permissions`
 * (server code) and is never imported by the UI.
 */
import { createMongoAbility, subject } from '@casl/ability'
import { unpackRules } from '@casl/ability/extra'
import type {
  AppAbility,
  PackedRule,
  PackedRules,
  ShapedSubject,
} from '@rocketflare/shared/kit/permissions'
import {
  type ShapedSubjectType,
  type SubjectShapes,
  subjectFields,
} from '@rocketflare/shared/kit/subjects'
import { createContext, type ReactNode, useContext, useMemo } from 'react'
import { useAuth } from '@/ui/hooks/useAuth'

export type { AppAbility }

/** Rebuild an ability from the session's packed rules. Exported for tests and non-React code. */
export function abilityFromPackedRules(rules: PackedRules): AppAbility {
  return createMongoAbility<AppAbility>(unpackRules(rules as PackedRule[]))
}

/**
 * A record as the session's rules see it — `can('delete', instanceOf('Document', doc))` — carrying
 * exactly the fields its subject declares (the shared `subjectFields`, the server's shape too), so
 * the browser and the server answer the same question about the same record. Any check on
 * `AgentRun`, `Document` or `File` that is about ONE record passes it: a rule there may be
 * conditional ("their own"), and a name-only check answers "yes" whenever some record matches.
 */
export function instanceOf<S extends ShapedSubjectType>(
  type: S,
  row: SubjectShapes[S]
): ShapedSubject {
  return subject(type, subjectFields(type, row)) as unknown as ShapedSubject
}

/** An ability with no rules — what a logged-out reader carries. */
export function emptyAbility(): AppAbility {
  return createMongoAbility<AppAbility>([])
}

/** Defaults to an ability that permits nothing, so a stray render outside the provider hides. */
const AbilityContext = createContext<AppAbility>(emptyAbility())

export function useAbility(): AppAbility {
  return useContext(AbilityContext)
}

/** Derives the ability from `useAuth().session.permissions`; memoised on the rules array. */
export function AbilityProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const rules = session?.permissions
  const ability = useMemo(() => (rules ? abilityFromPackedRules(rules) : emptyAbility()), [rules])
  return <AbilityContext.Provider value={ability}>{children}</AbilityContext.Provider>
}
