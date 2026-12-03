/**
 * The checks a SERVICE makes for itself, with no Hono context: the caller's CASL action, and a
 * path id's shape. A service a route calls asserts its own action from the `ability` it is passed,
 * so a route that is rewritten — or forgets — cannot skip it. `guardPermission`
 * (`http/middleware/internal/permissions.ts`) throws through {@link assertCan}, so the 403 is the
 * same text wherever it is raised.
 */
import { detectSubjectType } from '@casl/ability'
import type {
  Actions,
  AppAbility,
  ShapedSubject,
  Subjects,
} from '@rocketflare/kit-contracts/registry/permissions'
import { ForbiddenError, NotFoundError } from '../../http/errors'

/** 403 `forbidden` unless `ability` allows `action` on `subject`. */
export function assertCan(
  ability: Pick<AppAbility, 'can'>,
  action: Actions,
  subject: Subjects
): void {
  if (!ability.can(action, subject)) {
    throw new ForbiddenError(`You do not have permission to ${action} ${subject}`)
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 404 `Not found: <name>` for an id that is not a UUID — never a database error. */
export function requireUuid(value: string | undefined, name: string): string {
  if (!value || !UUID_RE.test(value)) throw new NotFoundError(`Not found: ${name}`)
  return value
}

/**
 * 403 `forbidden` unless `ability` allows `action` on this INSTANCE (`subject(type, fields)`, from
 * `permissions/internal/subjects.ts`). The check for any subject a matrix cell may condition: a
 * name-only check answers "yes" whenever some rule could match.
 */
export function assertCanOn(
  ability: Pick<AppAbility, 'can'>,
  action: Actions,
  instance: ShapedSubject
): void {
  if (!ability.can(action, instance)) {
    throw new ForbiddenError(
      `You do not have permission to ${action} ${detectSubjectType(instance)}`
    )
  }
}
