/**
 * A load test, run by hand when somebody wants the numbers: no gate, CI job or release runs it.
 * Kit-only.
 *
 *   node scripts/load-test/load.mjs seed  [--rows 200000] [--orgs 50] [--people 100000] [--remote <host>]
 *   node scripts/load-test/load.mjs run   --url http://localhost:3000 [--clients 20] [--seconds 30] [--only <route>] [--json]
 *   node scripts/load-test/load.mjs clean [--remote <host>]
 *
 * `seed` and `clean` take the database from `DATABASE_URL`. **A database that is not on this machine is
 * refused** unless `--remote` repeats its host: seed a copy, never the database people use.
 *
 * - `seed` writes `--rows` agent runs with their usage, activity and documents over `--orgs`
 *   organisations, a year of them, and `--people` more people, one in five in the large organisation
 *   and each of those in three of its 200 groups: a name beside a row must not cost more as the platform grows. Three rows in ten are in ONE organisation, because a list that reads
 *   too much shows only there. It signs people in by writing sessions with random tokens, valid for a
 *   day, and leaves the tokens in `.test-results/load.json` for `run`. Seeding again replaces the last one.
 * - `run` keeps `--clients` people busy, each asking for the next page as soon as the last one arrives,
 *   half of them in the large organisation. It prints each route's requests, errors and p50 / p95 / p99,
 *   and exits 1 if any request failed. `--only` asks for one
 *   route alone. It sends no email and calls no model.
 * - `clean` deletes what `seed` wrote, and only that: the organisations with the slug `loadtest-…` and the
 *   people at `@loadtest.example.test`.
 *
 * What the numbers mean: the time is what this machine saw, its own network included, so compare two
 * runs from the same place and never one against a number somewhere else. `pnpm dev` is slower than a
 * deployed Worker and has one process: it shows a slow query, not a capacity.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const STATE = join(ROOT, '.test-results', 'load.json')
const SLUG = 'loadtest-'
const DOMAIN = 'loadtest.example.test'
const PEOPLE_PER_ORG = 10

/** The mix: a route, how often it is asked for, and which people may ask. */
const ROUTES = [
  { name: 'session', path: '/auth/session', weight: 3 },
  { name: 'home', path: '/api/home/summary', weight: 3 },
  { name: 'runs', path: '/api/agents/runs', weight: 4 },
  { name: 'runs, page 50', path: '/api/agents/runs?page=50', weight: 1 },
  { name: 'runs, failed', path: '/api/agents/runs?status=failed', weight: 1 },
  { name: 'members', path: '/api/members', weight: 2 },
  { name: 'groups', path: '/api/groups', weight: 1 },
  { name: 'documents', path: '/api/ai/documents', weight: 3 },
  { name: 'activity', path: '/api/activity', weight: 2 },
  { name: 'notifications', path: '/api/notifications', weight: 2 },
  { name: 'unread count', path: '/api/notifications/unread-count', weight: 3 },
  {
    name: 'mark read',
    path: '/api/notifications/read',
    weight: 1,
    method: 'POST',
    body: { all: true },
  },
]

function fail(message) {
  console.error(`✖ ${message}`)
  process.exit(2)
}

const { values: flags, positionals } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        url: { type: 'string' },
        rows: { type: 'string', default: '200000' },
        orgs: { type: 'string', default: '50' },
        people: { type: 'string', default: '100000' },
        clients: { type: 'string', default: '20' },
        seconds: { type: 'string', default: '30' },
        remote: { type: 'string' },
        only: { type: 'string' },
        json: { type: 'boolean', default: false },
      },
    })
  } catch (err) {
    return fail(err.message)
  }
})()

function count(name, min, max) {
  const value = Number(flags[name])
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(`--${name} must be a whole number from ${min} to ${max}`)
  }
  return value
}

/** The database in `DATABASE_URL`, opened only if it is local or its host was typed out. */
async function openDatabase() {
  const url = process.env.DATABASE_URL
  if (!url) fail('set DATABASE_URL to the database to fill')
  let host
  try {
    host = new URL(url).hostname
  } catch {
    fail('DATABASE_URL is not a URL')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(host)
  if (!local && flags.remote !== host) {
    fail(`${host} is not this machine. If it is a copy nobody uses, add --remote ${host}`)
  }
  const require = createRequire(join(ROOT, 'packages/kit-core/package.json'))
  const { default: postgres } = await import(require.resolve('postgres'))
  return postgres(url, { max: 1, onnotice: () => {} })
}

async function removeSeeded(sql) {
  // The organisations first: every tenant table cascades from them. In batches, so no one statement
  // deletes millions of rows.
  const orgs = await sql`select id from tenants where slug like ${`${SLUG}%`}`
  for (const { id } of orgs) await sql`delete from tenants where id = ${id}`
  // Deleting a person looks for their rows in every table that names one, most with no index for it:
  // quick only once the rows just deleted are out of the way.
  if (orgs.length) await sql`vacuum`
  const people = await sql`delete from users where email like ${`%@${DOMAIN}`}`
  rmSync(STATE, { force: true })
  return { orgs: orgs.length, people: people.count }
}

async function seed() {
  const rows = count('rows', 100, 5_000_000)
  const orgs = count('orgs', 2, 1000)
  const crowd = count('people', 0, 1_000_000)
  const sql = await openDatabase()
  const started = Date.now()
  const step = async (what, run) => {
    const from = Date.now()
    await run()
    console.log(`  ${what.padEnd(28)} ${((Date.now() - from) / 1000).toFixed(1)} s`)
  }
  try {
    const removed = await removeSeeded(sql)
    if (removed.orgs) console.log(`Removed the last seed: ${removed.orgs} organisations`)
    // A run's own prefix keeps the ids of two seeds apart. An id worked out from its number
    // lets SQL name a row's organisation and people with no lookup; it is shaped as a v4 uuid, which
    // the API's contracts ask for.
    const key = randomUUID()
    const uuid = text =>
      sql`overlay(overlay(md5(${key}::text || ${text}) placing '4' from 13) placing '8' from 17)::uuid`
    const org = n => uuid(sql`'org' || (${n})`)
    const person = (o, p) => uuid(sql`'person' || (${o}) || '-' || (${p})`)
    // Three rows in ten in organisation 0, the rest spread over the others.
    const orgOf = sql`case when i % 10 < 3 then 0 else 1 + i % ${orgs - 1}::int end`
    // The last person has no rows: a page of one's own rows, for somebody with none, reads the most.
    const personOf = person(sql`o`, sql`(i / 10) % ${PEOPLE_PER_ORG - 1}::int`)
    const at = sql`now() - random() * interval '365 days'`
    const source = n =>
      sql`(select i, ${orgOf} as o, ${at} as at from generate_series(1, ${n}::int) i) s`

    await step('organisations and people', async () => {
      await sql`insert into tenants (id, name, slug)
        select ${org(sql`o`)}, 'Load test ' || o, ${SLUG}::text || o from generate_series(0, ${orgs - 1}::int) o`
      const everyone = sql`generate_series(0, ${orgs - 1}::int) o, generate_series(0, ${PEOPLE_PER_ORG - 1}::int) p`
      await sql`insert into users (id, email, name, email_verified_at)
        select ${person(sql`o`, sql`p`)}, 'p' || o || '-' || p || ${`@${DOMAIN}`}::text, 'Person ' || p, now()
        from ${everyone}`
      await sql`insert into tenant_users (tenant_id, user_id, role)
        select ${org(sql`o`)}, ${person(sql`o`, sql`p`)}, case when p = 0 then 'owner' else 'member' end
        from ${everyone}`
    })
    await step(`${crowd} more people, 200 groups`, async () => {
      const member = uuid(sql`'crowd' || i`)
      const group = n => uuid(sql`'group' || (${n})`)
      const type = uuid(sql`'type'`)
      const all = sql`generate_series(1, ${crowd}::int) i`
      await sql`insert into users (id, email, name, email_verified_at, created_at)
        select ${member}, 'c' || i || ${`@${DOMAIN}`}::text, 'Colleague ' || i, now(), ${at} from ${all}`
      await sql`insert into tenant_users (tenant_id, user_id, role, joined_at)
        select ${org(sql`case when i % 5 = 0 then 0 else 1 + i % ${orgs - 1}::int end`)}, ${member}, 'member', ${at}
        from ${all}`
      await sql`insert into group_types (id, tenant_id, name) values (${type}, ${org(sql`0`)}, 'Team')`
      await sql`insert into groups (id, tenant_id, group_type_id, name)
        select ${group(sql`g`)}, ${org(sql`0`)}, ${type}, 'Group ' || g from generate_series(0, 199) g`
      await sql`insert into group_members (tenant_id, group_id, user_id)
        select ${org(sql`0`)}, ${group(sql`(i / 5 + k * 67) % 200`)}, ${member}
        from ${all}, generate_series(0, 2) k where i % 5 = 0`
    })
    await step(
      `${rows} agent runs`,
      () => sql`
      insert into agent_runs (id, tenant_id, agent_key, status, input, created_at, finished_at, requested_by_user_id, visibility)
      select ${uuid(sql`'run' || i`)}, ${org(sql`o`)}, 'loadtest-' || i % 8,
        case when i % 50 = 0 then 'failed' else 'succeeded' end,
        '{"text":"An input of ordinary length, for a load test."}', at, at, ${personOf}, 'tenant'
      from ${source(rows)}`
    )
    await step(
      'their usage',
      () => sql`
      insert into ai_usage (tenant_id, feature, provider, model, input_tokens, output_tokens, cost_microcents, agent_run_id, at)
      select tenant_id, 'agent', 'loadtest', 'loadtest', 1200, 300, 500, id, created_at
      from agent_runs where tenant_id in (select id from tenants where slug like ${`${SLUG}%`})`
    )
    await step(
      `${rows} activity events`,
      () => sql`
      insert into activity_events (tenant_id, type, created_at)
      select ${org(sql`o`)}, 'member.joined', at from ${source(rows)}`
    )
    await step(
      `${Math.ceil(rows / 4)} documents`,
      () => sql`
      insert into documents (tenant_id, title, status, created_at, visibility)
      select ${org(sql`o`)}, 'Document ' || i, 'ready', at, 'tenant' from ${source(Math.ceil(rows / 4))}`
    )
    await step(
      `${Math.ceil(rows / 4)} notifications`,
      () => sql`
      insert into notifications (tenant_id, user_id, type, title, created_at)
      select ${org(sql`o`)}, ${personOf}, 'loadtest', 'Notification ' || i, at from ${source(Math.ceil(rows / 4))}`
    )
    const people = []
    await step('sessions', async () => {
      for (let o = 0; o < orgs; o++) {
        // Everyone in the large organisation, two people in each other one.
        for (let p = 0; p < (o === 0 ? PEOPLE_PER_ORG : 2); p++) {
          const token = randomBytes(32).toString('base64url')
          const hash = createHash('sha256').update(token).digest('hex')
          await sql`insert into user_sessions (user_id, token_hash, selected_tenant_id, expires_at)
            select ${person(o, p)}, ${hash}, ${org(o)}, now() + interval '1 day'`
          people.push({ token, large: o === 0, owner: p === 0 })
        }
      }
    })
    await step('analyze', () => sql`analyze`)
    mkdirSync(dirname(STATE), { recursive: true })
    rmSync(STATE, { force: true })
    writeFileSync(STATE, JSON.stringify({ rows, orgs, crowd, people }), { mode: 0o600 })
    console.log(
      `✔ seeded in ${Math.round((Date.now() - started) / 1000)} s. Its sessions last a day.`
    )
  } finally {
    await sql.end()
  }
}

const at = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0

async function run() {
  if (!flags.url) fail('say what to load: --url http://localhost:3000')
  if (!existsSync(STATE)) fail('nothing is seeded: run `seed` first')
  const url = new URL(flags.url)
  const clients = count('clients', 1, 1000)
  const seconds = count('seconds', 1, 3600)
  const { people, rows, orgs, crowd } = JSON.parse(readFileSync(STATE, 'utf8'))
  const ask = async (who, route) => {
    const from = performance.now()
    try {
      const res = await fetch(new URL(route.path, url), {
        method: route.method ?? 'GET',
        redirect: 'manual',
        headers: {
          // The deployed name, which a local http app reads too.
          Cookie: `__Host-session=${who.token}`,
          ...(route.body ? { 'Content-Type': 'application/json', Origin: url.origin } : {}),
        },
        body: route.body ? JSON.stringify(route.body) : undefined,
        signal: AbortSignal.timeout(30_000),
      })
      const text = await res.text()
      return { ms: performance.now() - from, error: res.ok ? null : String(res.status), text }
    } catch (err) {
      return { ms: performance.now() - from, error: err.cause?.code ?? err.name, text: '' }
    }
  }

  // Signed in at all? `/auth/session` answers 200 to anybody, so ask a route that does not.
  const first = await ask(
    people[0],
    ROUTES.find(r => r.name === 'runs')
  )
  if (first.error) {
    fail(
      `the first request answered ${first.error}. Is ${url.origin} up, over the database that was seeded, within a day?`
    )
  }

  const groups = { large: people.filter(p => p.large), other: people.filter(p => !p.large) }
  const routes = flags.only ? ROUTES.filter(r => r.name === flags.only) : ROUTES
  if (!routes.length) fail(`--only takes one of: ${ROUTES.map(r => r.name).join(', ')}`)
  const mix = routes.flatMap(r => Array(r.weight).fill(r))
  const pick = list => list[Math.floor(Math.random() * list.length)]
  const results = new Map()
  const note = (route, size, { ms, error }) => {
    const key = `${route.name}|${size}`
    const entry = results.get(key) ?? { route: route.name, organisation: size, ms: [], errors: {} }
    results.set(key, entry)
    if (error) entry.errors[error] = (entry.errors[error] ?? 0) + 1
    else entry.ms.push(ms)
  }
  const work = async (seconds, record) => {
    const end = performance.now() + seconds * 1000
    await Promise.all(
      Array.from({ length: clients }, async (_, i) => {
        const size = i % 2 === 0 ? 'large' : 'other'
        while (performance.now() < end) {
          const route = pick(mix)
          // Only an owner, or an admin, reads these two.
          const who = pick(
            ['activity', 'groups'].includes(route.name)
              ? groups[size].filter(p => p.owner)
              : groups[size]
          )
          const result = await ask(who, route)
          if (record) note(route, size, result)
        }
      })
    )
  }
  await work(Math.min(3, seconds), false) // Warm: the first requests build the app and open connections.
  const from = performance.now()
  await work(seconds, true)
  const took = (performance.now() - from) / 1000

  const order = ROUTES.map(r => r.name)
  const table = [...results.values()]
    .sort(
      (a, b) =>
        order.indexOf(a.route) - order.indexOf(b.route) ||
        (a.organisation < b.organisation ? -1 : 1)
    )
    .map(({ ms, errors, ...entry }) => {
      ms.sort((a, b) => a - b)
      const failed = Object.values(errors).reduce((a, b) => a + b, 0)
      const [p50, p95, p99] = [0.5, 0.95, 0.99].map(q => Math.round(at(ms, q)))
      return { ...entry, requests: ms.length + failed, p50, p95, p99, failed, errors }
    })
  const total = table.reduce((n, r) => n + r.requests, 0)
  const failed = table.reduce((n, r) => n + r.failed, 0)
  if (flags.json) {
    console.log(
      JSON.stringify(
        { url: url.origin, clients, seconds, rows, orgs, crowd, total, failed, routes: table },
        null,
        2
      )
    )
  } else {
    console.log(
      `${url.origin}: ${clients} clients for ${seconds} s, over ${rows} runs and ${crowd} people in ${orgs} organisations\n`
    )
    console.log('route             organisation  requests   p50   p95   p99 ms  failed')
    for (const r of table) {
      const why = Object.entries(r.errors)
        .map(([k, n]) => `${k} ×${n}`)
        .join(', ')
      const cells = [r.requests, r.p50, r.p95, r.p99].map((n, i) => String(n).padStart(i ? 6 : 8))
      console.log(
        `${r.route.padEnd(17)} ${r.organisation.padEnd(12)}  ${cells.join('')}     ${r.failed || '-'} ${why}`
      )
    }
    console.log(`\n${total} requests, ${(total / took).toFixed(0)} a second, ${failed} failed`)
  }
  if (failed) process.exitCode = 1
}

async function clean() {
  const sql = await openDatabase()
  try {
    const { orgs, people } = await removeSeeded(sql)
    console.log(`✔ removed ${orgs} organisations and ${people} people`)
  } finally {
    await sql.end()
  }
}

const commands = { seed, run, clean }
const command = commands[positionals[0]]
if (!command) fail('usage: load.mjs seed | run --url <origin> | clean (the header has the flags)')
await command()
