/**
 * A rule about roles is the matrix's — a CASL check, a role property (`seesAllRows`, `platform`,
 * `countsAsMember`), a role list derived from it (`rolesThatCan`) — not a comparison with a
 * role's NAME, which an app's matrix cannot reach. The comparisons that remain in `src/` are listed
 * here, each with its fate and reason; a NEW one fails until it is moved to the matrix or added
 * with its reason. Kit-only: it pins the kit's own source, which an app edits.
 *
 * Fates: (c) an owner backstop, code whatever the matrix says (each tested under a matrix trying
 * to grant it away, `tests/api/role-rules-backstops.test.ts`); (d) display or ordering, never an
 * authority decision; (p) the platform's role, fixed by `checkMatrix`; (v) not a membership role
 * at all — a grant's role, an agent's `approvers` policy, a nav guard's key, the IdP's mapping.
 *
 * Scanned: `src/` without the installed plugins' trees (their own repositories), comments out.
 * A comparison is `=== 'owner'` / `!== 'owner'` (either side), `IN ('owner'`, `includes('owner'`,
 * `eq(column, 'owner'`, or `owner: <number>` (a rank or a count keyed by role).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = path.join(import.meta.dirname, '../../src')

type Fate = 'c' | 'd' | 'p' | 'v'
interface Allowed {
  count: number
  fate: Fate
  reason: string
}

/** `file: role` → how many comparisons with that name the file holds, why each stays. */
const ALLOWED: Record<string, Allowed> = {
  'api/middleware/permissions.ts: owner': {
    count: 1,
    fate: 'c',
    reason: '`isOwnerLevel` itself: owner-only is code (delete, slug, assign owner)',
  },
  'api/services/members.ts: owner': {
    count: 7,
    fate: 'c',
    reason: 'only an owner makes, unmakes or removes an owner; the last owner stays (countOwners)',
  },
  'api/services/invitations.ts: owner': {
    count: 6,
    fate: 'c',
    reason:
      'only an owner invites an owner (issue and accept re-check); the owned-tenants ceiling counts owners',
  },
  'api/utils/db/tenant-helpers.ts: owner': {
    count: 1,
    fate: 'c',
    reason: '`MAX_OWNED_TENANTS_PER_USER` counts the organisations a person owns',
  },
  'api/services/idp-tenancy.ts: owner': {
    count: 2,
    fate: 'c',
    reason: 'the IdP never demotes or removes an owner (upsert, deprovision)',
  },
  'api/services/idp-tenancy.ts: support': {
    count: 2,
    fate: 'p',
    reason: 'the IdP never touches the platform’s support row; support is fixed by checkMatrix',
  },
  'api/services/admin.ts: support': {
    count: 2,
    fate: 'p',
    reason: 'the admin console mints and lists the support role by name: it is the platform’s',
  },
  'api/services/members.ts: support': {
    count: 1,
    fate: 'p',
    reason: 'endSupportMemberships deletes exactly the support rows the console minted',
  },
  'permissions/roles.ts: support': {
    count: 1,
    fate: 'p',
    reason: 'checkMatrix: only support may hold a platform subject (its `access all`)',
  },
  'api/services/invitations.ts: member': {
    count: 1,
    fate: 'd',
    reason: 'ROLE_RANK: accept never lowers a membership; who may issue it is roleMayIssue',
  },
  'api/services/invitations.ts: admin': {
    count: 1,
    fate: 'd',
    reason: 'ROLE_RANK, as above',
  },
  'api/services/invitations.ts: support': {
    count: 1,
    fate: 'd',
    reason: 'ROLE_RANK, as above',
  },
  'permissions/domains.ts: member': {
    count: 1,
    fate: 'd',
    reason: 'RANK: the best of several grants a person holds in one unit (member → admin only)',
  },
  'permissions/domains.ts: admin': { count: 1, fate: 'd', reason: 'RANK, as above' },
  'permissions/domains.ts: owner': { count: 1, fate: 'd', reason: 'RANK, as above' },
  'permissions/domains.ts: support': { count: 1, fate: 'd', reason: 'RANK, as above' },
  'api/services/home.ts: owner': {
    count: 1,
    fate: 'd',
    reason: 'Home’s team card: a count per role (who is counted is `countsAsMember`)',
  },
  'api/services/home.ts: admin': { count: 1, fate: 'd', reason: 'the team card, as above' },
  'api/services/home.ts: member': { count: 1, fate: 'd', reason: 'the team card, as above' },
  'ui/lib/activity-words.ts: member': {
    count: 1,
    fate: 'd',
    reason: 'the activity sentence: "invited x" without "as member"',
  },
  'ui/lib/activity-words.ts: admin': {
    count: 2,
    fate: 'd',
    reason: 'the activity sentence: "an admin" / a group "admin" of a domain',
  },
  'ui/lib/member-access.ts: owner': {
    count: 5,
    fate: 'c',
    reason: 'the roster mirrors the owner backstops (the server decides; this only hides)',
  },
  'ui/lib/member-access.ts: support': {
    count: 1,
    fate: 'p',
    reason: 'the roster offers no Remove on the platform’s support row (support_role_locked)',
  },
  'api/services/agents/hitl.ts: admin': {
    count: 2,
    fate: 'v',
    reason: 'a domain grant’s role (`member` | `admin`), and whether `admin` administers runs',
  },
  'api/services/agents/visibility.ts: admin': {
    count: 1,
    fate: 'v',
    reason: 'the agent’s `approvers` policy',
  },
  'api/services/agents/asks.ts: admin': {
    count: 1,
    fate: 'v',
    reason: 'the agent’s `approvers` policy',
  },
  'ui/hooks/useMayAnswer.ts: admin': {
    count: 1,
    fate: 'v',
    reason: 'the agent’s `approvers` policy',
  },
  'ui/hooks/useNavGuard.ts: admin': {
    count: 1,
    fate: 'v',
    reason: 'the nav guard key `admin`, answered by `manage TenantMember`',
  },
  'kit-config/core.ts: admin': {
    count: 1,
    fate: 'v',
    reason: '`OIDC_ROLE_MAP` parsing: the IdP may map to admin or member',
  },
  'kit-config/core.ts: member': { count: 1, fate: 'v', reason: '`OIDC_ROLE_MAP`, as above' },
}

const ROLE =
  /(?:(?:[!=]==|\bIN\s*\(|\bincludes\(|\beq\([^()]*?,)\s*['"](owner|admin|member|support)['"])|(?:['"](owner|admin|member|support)['"]\s*[!=]==)|(?:\b(owner|admin|member|support)\s*:\s*\d)/g

/** `src/` minus the installed plugins' own trees (`plugins/<id>/`); the seam itself is scanned. */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = path.join(dir, name)
    const rel = path.relative(SRC, full).split(path.sep).join('/')
    if (statSync(full).isDirectory()) {
      const pluginTree = rel.startsWith('plugins/') && rel !== 'plugins/api'
      return pluginTree && !rel.startsWith('plugins/api/') ? [] : walk(full)
    }
    return /\.(ts|tsx)$/.test(name) ? [full] : []
  })
}

/** Comments out (a `//` inside a string such as a URL is kept), so prose is not counted. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

function comparisons(sources: Iterable<[string, string]>): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const [rel, text] of sources) {
    for (const m of code(text).matchAll(ROLE)) {
      const key = `${rel}: ${m[1] ?? m[2] ?? m[3]}`
      counts[key] = (counts[key] ?? 0) + 1
    }
  }
  return counts
}

function* kitSources(): Generator<[string, string]> {
  for (const file of walk(SRC)) {
    yield [path.relative(SRC, file).split(path.sep).join('/'), readFileSync(file, 'utf8')]
  }
}

describe('a rule about roles reads the matrix, not a role name', () => {
  it('lists every remaining comparison with a role name, each with its fate', () => {
    const allowed = Object.fromEntries(Object.entries(ALLOWED).map(([k, v]) => [k, v.count]))
    expect(comparisons(kitSources())).toEqual(allowed)
  })

  it('finds each shape it guards against, and not one in a comment', () => {
    const sample = `
      if (auth.tenantUser?.role === 'admin') x()
      if ('owner' !== role) y()
      sql\`\${t.role} IN ('owner', 'admin')\`
      roles.includes('member')
      eq(tenantUsers.role, 'support')
      const RANK = { member: 1 }
      // role === 'owner' in prose
      /** role !== 'admin' in a doc */
    `
    expect(comparisons([['x.ts', sample]])).toEqual({
      'x.ts: admin': 1,
      'x.ts: owner': 2,
      'x.ts: member': 2,
      'x.ts: support': 1,
    })
  })
})
