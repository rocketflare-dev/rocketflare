/**
 * The one actor type: its three kinds, who may build each, what the record keeps of it, and that
 * only a person satisfies a condition on the asking person.
 */

import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { kit } from '@/kit'
import { resolveCondition } from '../../src/permissions/conditions'
import {
  type Actor,
  actorColumns,
  actorRef,
  actorUserId,
  buildAbility,
  type PersonActor,
  PUBLIC_ACTOR,
  personActor,
  type SystemActor,
} from '../../src/permissions/internal'
import {
  type AbilityContext,
  buildAbility as buildAbilityDirect,
} from '../../src/permissions/internal/abilities'
import { instanceOf } from '../../src/permissions/internal/subjects'
import { SystemActorUnitError, systemActor } from '../../src/permissions/internal/system-actor'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

const ME = '00000000-0000-4000-8000-0000000000aa'
const person = personActor('session', { userId: ME, tenantId: 't', role: 'member', groupIds: [] })

describe('the actor', () => {
  it('a person keeps the credential as `via` and is frozen', () => {
    expect(person).toEqual({
      kind: 'person',
      via: 'session',
      userId: ME,
      tenantId: 't',
      role: 'member',
      groupIds: [],
    })
    expect(Object.isFrozen(person)).toBe(true)
  })

  it('a system actor names its unit, has no userId, and refuses an empty unit', () => {
    const actor = systemActor('kit:core')
    expect(actor).toEqual({ kind: 'system', unit: 'kit:core' })
    expect('userId' in actor).toBe(false)
    expect(Object.isFrozen(actor)).toBe(true)
    expect(systemActor('inbox', { onBehalfOf: ME })).toEqual({
      kind: 'system',
      unit: 'inbox',
      onBehalfOf: ME,
    })
    expect(() => systemActor('')).toThrow(SystemActorUnitError)
  })

  it('an object literal of the system shape is not a system actor (the brand)', () => {
    // @ts-expect-error -- only `systemActor` writes the brand
    const forged: SystemActor = { kind: 'system', unit: 'kit:core' }
    expect(forged.kind).toBe('system')
    expectTypeOf(systemActor('x')).toEqualTypeOf<SystemActor>()
  })

  it('the record keeps kind, unit and via', () => {
    expect(actorColumns(person)).toEqual({
      actorKind: 'person',
      actorUnit: null,
      actorVia: 'session',
    })
    expect(actorColumns(systemActor('kit:agents'))).toEqual({
      actorKind: 'system',
      actorUnit: 'kit:agents',
      actorVia: null,
    })
    expect(actorColumns(PUBLIC_ACTOR)).toEqual({
      actorKind: 'public',
      actorUnit: null,
      actorVia: null,
    })
    expect(actorColumns(undefined)).toEqual({ actorKind: null, actorUnit: null, actorVia: null })
    expect(actorUserId(person)).toBe(ME)
    expect(actorUserId(systemActor('x', { onBehalfOf: ME }))).toBe(ME)
    expect(actorUserId(systemActor('x'))).toBeNull()
    expect(actorUserId(PUBLIC_ACTOR)).toBeNull()
  })

  it('AbilityContext.actor is the one Actor type', () => {
    expectTypeOf<NonNullable<AbilityContext['actor']>>().toEqualTypeOf<Actor>()
    expectTypeOf<Extract<Actor, { kind: 'person' }>>().toEqualTypeOf<PersonActor>()
  })
})

describe('a condition on the asking person', () => {
  const when = { requestedByUserId: actorRef('userId') }

  it('resolves to the person', () => {
    expect(resolveCondition(when, person)).toEqual({ requestedByUserId: ME })
  })

  for (const [kind, actor] of [
    ['system', systemActor('kit:core', { onBehalfOf: ME })],
    ['public', PUBLIC_ACTOR],
    ['no', null],
  ] as const) {
    it(`matches nothing for ${kind} actor, even one standing in for the person`, () => {
      expect(resolveCondition(when, actor)).toEqual({ requestedByUserId: { $in: [] } })
      const units = kit.units
      const ability = buildAbility(
        { role: 'member', isGlobalAdmin: false, features: [], actor },
        units
      )
      expect(
        ability.can(
          'update',
          instanceOf('AgentRun', { agentKey: 'a', requestedByUserId: ME, domain: 'core' })
        )
      ).toBe(false)
      // A person asking about the same record may.
      const mine = buildAbilityDirect(
        { role: 'member', isGlobalAdmin: false, features: [], actor: person },
        units
      )
      expect(
        mine.can(
          'update',
          instanceOf('AgentRun', { agentKey: 'a', requestedByUserId: ME, domain: 'core' })
        )
      ).toBe(true)
    })
  }
})
