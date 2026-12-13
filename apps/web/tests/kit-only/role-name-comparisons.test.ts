/**
 * A rule about roles is the matrix's — a CASL check, a role property (`seesAllRows`, `platform`,
 * `countsAsMember`), a role list derived from it (`rolesThatCan`) — not a comparison with a
 * role's NAME, which an app's matrix cannot reach. The comparisons that remain in `src/` are listed
 * here, each with its fate and reason; a NEW one fails until it is moved to the matrix or added
 * with its reason. Kit-only: it pins the kit's own source, which an app edits.
 *
 * Fates: (c) an owner backstop, code whatever the matrix says (each tested under a matrix trying
 * to grant it away, `packages/kit-core/tests/api/role-rules-backstops.test.ts`); (d) display or ordering, never an
 * authority decision; (p) the platform's role, fixed by `checkMatrix`; (v) not a membership role
 * at all — a grant's role, an agent's `approvers` policy, a nav guard's key, the IdP's mapping.
 *
 * Scanned: `src/` without the installed plugins' trees (their own repositories), and every kit
 * package's `src/`, comments out.
 * A comparison is `=== 'owner'` / `!== 'owner'` (either side), `IN ('owner'`, `includes('owner'`,
 * `eq(column, 'owner'`, or `owner: <number>` (a rank or a count keyed by role).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'
import { listPackages } from '@rocketflare/kit-tools/repository/source-roots'
import { describe, expect, it } from 'vitest'

const REPO = path.join(import.meta.dirname, '../../../..')
const SRC = path.join(REPO, 'apps/web/src')

type Fate = 'c' | 'd' | 'p' | 'v'
interface Allowed {
  count: number
  fate: Fate
  reason: string
}

/**
 * `file: role` → how many comparisons with that name the file holds, why each stays. A kit file is
 * named by package and subpath (`packages/kit-tools/src/repository/kit-files.mjs`), so an entry holds wherever it is.
 */
const ALLOWED: Record<string, Allowed> = {
  'kit-core/http/middleware/internal/permissions: owner': {
    count: 1,
    fate: 'c',
    reason: '`isOwnerLevel` itself: owner-only is code (delete, slug, assign owner)',
  },
  'kit-core/org/members: owner': {
    count: 7,
    fate: 'c',
    reason: 'only an owner makes, unmakes or removes an owner; the last owner stays (countOwners)',
  },
  'kit-core/org/invitations: owner': {
    count: 5,
    fate: 'c',
    reason:
      'only an owner invites an owner (issue and accept re-check); the owned-tenants ceiling counts owners',
  },
  'kit-core/org/internal/tenant-creation: owner': {
    count: 1,
    fate: 'c',
    reason: '`MAX_OWNED_TENANTS_PER_USER` counts the organisations a person owns',
  },
  'kit-core/identity/idp/internal/idp-tenancy: owner': {
    count: 2,
    fate: 'c',
    reason: 'the IdP never demotes or removes an owner (upsert, deprovision)',
  },
  'kit-core/identity/idp/internal/idp-tenancy: support': {
    count: 2,
    fate: 'p',
    reason: 'the IdP never touches the platform’s support row; support is fixed by checkMatrix',
  },
  'kit-core/admin/internal/admin: support': {
    count: 2,
    fate: 'p',
    reason: 'the admin console mints and lists the support role by name: it is the platform’s',
  },
  'kit-core/org/members: support': {
    count: 1,
    fate: 'p',
    reason: 'endSupportMemberships deletes exactly the support rows the console minted',
  },
  'kit-core/permissions/roles: support': {
    count: 1,
    fate: 'p',
    reason: 'checkMatrix: only support may hold a platform subject (its `access all`)',
  },
  'kit-core/permissions/roles: member': {
    count: 1,
    fate: 'v',
    reason: 'checkMatrix: a confined role’s unit grants are a member’s at most',
  },
  'kit-core/permissions/internal/abilities: admin': {
    count: 1,
    fate: 'v',
    reason: 'a confined role never receives an admin’s unit grants',
  },
  'kit-core/permissions/internal/abilities: owner': {
    count: 1,
    fate: 'v',
    reason: 'a confined role never receives an owner’s unit grants',
  },
  'kit-contracts/registry/roles: admin': {
    count: 2,
    fate: 'v',
    reason:
      'a declared role’s `like` and `unitGrantsAs` name the built-in it is based on; only admin or member',
  },
  'kit-contracts/registry/roles: member': {
    count: 4,
    fate: 'v',
    reason:
      'a declared role’s `like` names the built-in it is based on; a confined role is `like` and `unitGrantsAs` member only',
  },
  'kit-core/home/home: owner': {
    count: 1,
    fate: 'd',
    reason: 'Home’s team card: a count per role (who is counted is `countsAsMember`)',
  },
  'kit-core/home/home: admin': { count: 1, fate: 'd', reason: 'the team card, as above' },
  'kit-core/home/home: member': { count: 1, fate: 'd', reason: 'the team card, as above' },
  'kit-ui/display/activity-words: member': {
    count: 1,
    fate: 'd',
    reason: 'the activity sentence: "invited x" without "as member"',
  },
  'kit-ui/display/activity-words: admin': {
    count: 1,
    fate: 'v',
    reason: 'the activity sentence: a group "admin" of a domain (a grant’s role)',
  },
  'kit-ui/components/permissions/member-access: owner': {
    count: 5,
    fate: 'c',
    reason: 'the roster mirrors the owner backstops (the server decides; this only hides)',
  },
  'kit-agents/interrupts/internal/hitl: admin': {
    count: 2,
    fate: 'v',
    reason: 'a domain grant’s role (`member` | `admin`), and whether `admin` administers runs',
  },
  'kit-agents/runs/internal/visibility: admin': {
    count: 1,
    fate: 'v',
    reason: 'the agent’s `approvers` policy',
  },
  'kit-agents/interrupts/asks: admin': {
    count: 1,
    fate: 'v',
    reason: 'the agent’s `approvers` policy',
  },
  'kit-ui/hooks/useMayAnswer: admin': {
    count: 1,
    fate: 'v',
    reason: 'the agent’s `approvers` policy',
  },
  'kit-ui/hooks/useNavGuard: admin': {
    count: 1,
    fate: 'v',
    reason: 'the nav guard key `admin`, answered by `manage TenantMember`',
  },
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

/**
 * The packages that name roles as data, never as a rule: the seed (the accounts it writes, one per
 * role), the test kit (a conformance suite asserting the matrix row by row) and the eval kit.
 */
const ROLES_AS_DATA = new Set(['kit-tools', 'kit-testkit', 'kit-evals'])

/**
 * `src/` as above, and every kit package that has its own folder but `ROLES_AS_DATA`:
 * repo-relative paths.
 */
function* kitSources(): Generator<[string, string]> {
  const moved = listPackages(REPO, { kinds: ['kit'] })
    .filter(p => !ROLES_AS_DATA.has(p.name))
    .map(p => path.join(REPO, p.dir, 'src'))
  for (const file of [SRC, ...moved].flatMap(walk)) {
    yield [path.relative(REPO, file).split(path.sep).join('/'), readFileSync(file, 'utf8')]
  }
}

/** `ALLOWED`'s counts, keyed by repo path. */
function allowedCounts(): Record<string, number> {
  return Object.fromEntries(
    Object.entries(ALLOWED).map(([key, v]) => {
      const at = key.lastIndexOf(': ')
      return [`${fileOf(key.slice(0, at))}${key.slice(at)}`, v.count]
    })
  )
}

describe('a rule about roles reads the matrix, not a role name', () => {
  it('lists every remaining comparison with a role name, each with its fate', () => {
    expect(comparisons(kitSources())).toEqual(allowedCounts())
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
