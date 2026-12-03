/**
 * The route pins (`route-pins-harness.ts`) of the example read-list commands, `members list`,
 * `keys list` and `activity list`: an app that deletes them deletes this file with them.
 */

import { runActivityList } from '@rocketflare/kit-cli/commands/activity'
import { runKeysList } from '@rocketflare/kit-cli/commands/keys'
import { runMembersList } from '@rocketflare/kit-cli/commands/members'
import { describe } from 'vitest'
import { type Case, pinCases } from './route-pins-harness'

const CASES: Case[] = [
  {
    name: 'members list --page 2 --page-size 5',
    run: ctx => runMembersList(ctx, { page: 2, pageSize: 5 }),
    sends: { method: 'GET', path: '/api/members?page=2&pageSize=5' },
  },
  { name: 'keys list', run: runKeysList, sends: { method: 'GET', path: '/api/keys' } },
  {
    name: 'activity list --type member.invited --page 3',
    run: ctx => runActivityList(ctx, { type: 'member.invited', page: 3 }),
    sends: { method: 'GET', path: '/api/activity?page=3&type=member.invited' },
  },
]

describe('each example command sends its request, and ends an error status in its exit code', () => {
  pinCases(CASES)
})
