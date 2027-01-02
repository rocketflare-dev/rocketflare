/**
 * The test files kit 1.6 (testing scope) took out of an app's scaffold, each with where it went and
 * why (`docs/CONCEPTS.md` §13.6). An app's gate no
 * longer holds the kit's tests: a harm check runs from the test kit in every app (the always tier,
 * `packages/kit-testkit/checks/`), a test of the kit's own scaffold is kit-only, and a test of one
 * package's behaviour is that package's own (`pnpm test --kit <id>`).
 *
 * The upgrader reads it twice:
 *
 * - **the why**: a moved file the app never changed is deleted and the report says where it went; a
 *   copy the app edited is kept (a file the release removes is never merged) and the report says
 *   what to do with it:
 *   the app's own cases to a test of its own, its exemptions to `apps/web/src/kit-checks.ts`, then
 *   delete the file;
 * - **the exemptions**: where a kept copy declares an allow-list the kit check now reads from
 *   `kit-checks.ts` (job payloads' `APP_ALLOWLIST`, the unscoped allow-list's
 *   `APP_UNSCOPED_ALLOWLIST`, the instance checks' `GATES`, the route host's `waive`), the entries
 *   the app added (those the base release's file did not hold) are written into `kit-checks.ts`
 *   under the check's key, and the report lists the move first: until then the kit check runs
 *   without them and fails.
 *
 * Pure: texts in, texts out. The parser reads object literals of string entries only; anything
 * else (a spread, a computed key, a value that is not a string) is left for a person, never
 * guessed.
 */

/** The app's inputs to the kit checks, repo-relative. */
export const KIT_CHECKS_FILE = 'apps/web/src/kit-checks.ts'

const CHECKS = 'packages/kit-testkit/checks'
const KO = 'apps/web/tests/kit-only'

/**
 * @typedef {{ constant?: string, property?: string }} InputSource where the kept copy declares
 *   the entries: a `const NAME = { … }`, or a `name: { … }` property (the route host's `waive`)
 * @typedef {{
 *   from: string,
 *   to: string[],
 *   as: 'check' | 'kit-only' | 'package' | 'harness',
 *   input?: { key: string, from: InputSource[] },
 * }} MovedTest
 */

const row = (from, as, to, input) => ({ from, as, to: [to].flat(), ...(input ? { input } : {}) })
const check = (from, to, input) => row(from, 'check', to, input)
const kitOnly = (from, to) => row(from, 'kit-only', to)
const pkg = (from, to) => row(from, 'package', to)

const api = name => `apps/web/tests/api/${name}`
const config = name => `apps/web/tests/config/${name}`
const ui = name => `apps/web/tests/ui/${name}`

/**
 * The UI page tests the kit ships of its own scaffold pages (§1d): kit-only, same name.
 * Each row follows the move record (`scripts/lib/test-homes.json`, kit repository only).
 */
const UI_SCAFFOLD = [
  'admin-access-requests.test.tsx',
  'admin-tenant-list.test.tsx',
  'agent-models-settings.test.tsx',
  'agents-page.test.tsx',
  'ai-config-form.test.tsx',
  'ai-settings.test.tsx',
  'api-keys.test.tsx',
  'auth-frame.test.tsx',
  'avatar-upload.test.tsx',
  'brand-assembly.test.tsx',
  'brand-pins.test.tsx',
  'branding.test.tsx',
  'chat-page.test.tsx',
  'cli-confirm.test.tsx',
  'dev-accounts.test.ts',
  'document-view.test.tsx',
  'documents-page.test.tsx',
  'domain-access.test.tsx',
  'domain-flows.test.tsx',
  'groups.test.tsx',
  'home-chat.test.tsx',
  'home-documents.test.tsx',
  'home-runs.test.tsx',
  'invite-accept.test.tsx',
  'knowledge-browse.test.tsx',
  'knowledge-entity-page.test.tsx',
  'knowledge-review.test.tsx',
  'login.test.tsx',
  'magic-link-confirm.test.tsx',
  'mcp-settings.test.tsx',
  'members-access.test.tsx',
  'no-tenant-pages.test.tsx',
  'oauth-consent.test.tsx',
  'people.test.tsx',
  'plugin-header.test.tsx',
  'plugin-route-tiers.test.tsx',
  'plugin-settings-tabs.test.tsx',
  'profile-connected-apps.test.tsx',
  'profile-sign-in-methods.test.tsx',
  'prompts-settings.test.tsx',
  'roles-added-role.test.tsx',
  'router-instance.test.tsx',
  'run-agent-modal.test.tsx',
  'run-page.test.tsx',
  'search-page.test.tsx',
  'select-tenant.test.tsx',
  'usage-settings.test.tsx',
]

/** @type {readonly MovedTest[]} */
export const MOVED_TESTS = Object.freeze([
  // The api tests (§1a; S3).
  check(api('agent-recordings.test.ts'), [
    `${CHECKS}/api/agent-recordings.test.ts`,
    'packages/kit-agents/tests/config/version-bump.test.ts',
  ]),
  check(api('health.test.ts'), [
    `${CHECKS}/api/api-prefixes.test.ts`,
    'packages/kit-core/tests/api/http-envelope.test.ts',
  ]),
  kitOnly(
    api('inventory-public-functions.test.ts'),
    `${KO}/api/inventory-public-functions.test.ts`
  ),
  kitOnly(api('lazy-mount.test.ts'), `${KO}/api/lazy-mount.test.ts`),
  check(api('mount-middleware-once.test.ts'), `${CHECKS}/api/middleware-once.test.ts`),
  check(api('rls-coverage.test.ts'), `${CHECKS}/api/rls-coverage.test.ts`),
  check(api('roles-conformance.test.ts'), `${CHECKS}/api/roles-conformance.test.ts`),
  row(api('roles-host.ts'), 'harness', 'packages/kit-testkit/src/conformance/roles-host.ts'),
  check(api('route-conformance.test.ts'), `${CHECKS}/api/route-conformance.test.ts`, {
    key: 'routeWaivers',
    from: [{ property: 'waive' }],
  }),
  check(api('schema-invariants.test.ts'), `${CHECKS}/api/schema-invariants.test.ts`),
  kitOnly(api('schema-relations-chat.test.ts'), `${KO}/api/schema-relations-chat.test.ts`),
  kitOnly(
    api('schema-relations-knowledge.test.ts'),
    `${KO}/api/schema-relations-knowledge.test.ts`
  ),
  kitOnly(api('schema-relations.test.ts'), `${KO}/api/schema-relations.test.ts`),
  kitOnly(api('spa-catch-all.test.ts'), `${KO}/api/spa-catch-all.test.ts`),
  pkg(
    api('units-hooks-conformance.test.ts'),
    'packages/kit-testkit/tests/api/units-hooks-conformance.test.ts'
  ),
  // The driver suites (§1b; S1).
  check('apps/web/tests/driver/driver.test.ts', `${CHECKS}/driver/driver.test.ts`),
  check('apps/web/tests/driver/identity.test.ts', `${CHECKS}/driver/identity.test.ts`),
  check('apps/web/tests/driver/unreachable.test.ts', `${CHECKS}/driver/unreachable.test.ts`),
  row(
    'apps/web/tests/driver/implementation.ts',
    'harness',
    'packages/kit-testkit/src/conformance/database-host.ts'
  ),
  // The config tests (§1c; S1, S2).
  check(config('dev-server-files.test.ts'), `${CHECKS}/config/dev-server-files.test.ts`),
  kitOnly(config('driver-conformance.test.ts'), [
    `${KO}/conformance-suites-ship.test.ts`,
    'packages/kit-testkit/tests/config/conformance-suites-skip-nothing.test.ts',
  ]),
  check(config('driver-results.test.ts'), [
    `${CHECKS}/config/driver-results.test.ts`,
    'packages/kit-tools/tests/config/driver-results.test.ts',
  ]),
  check(config('global-scope.test.ts'), `${CHECKS}/config/global-scope.test.ts`),
  check(
    config('instance-checks.test.ts'),
    [
      `${CHECKS}/config/instance-checks.test.ts`,
      'packages/kit-tools/tests/config/instance-checks.test.ts',
    ],
    { key: 'instanceCheckGates', from: [{ constant: 'GATES' }] }
  ),
  check(config('isolation-contract.test.ts'), `${CHECKS}/config/isolation-contract.test.ts`),
  check(config('job-payloads.test.ts'), `${CHECKS}/config/job-payloads.test.ts`, {
    key: 'jobPayloadAllowlist',
    from: [{ constant: 'APP_ALLOWLIST' }],
  }),
  check(config('module-registry.test.ts'), `${CHECKS}/config/module-registry.test.ts`),
  check(config('node-apis.test.ts'), [
    `${CHECKS}/config/node-apis.test.ts`,
    'packages/kit-tools/tests/config/node-apis.test.ts',
  ]),
  ...[
    'ai',
    'converter',
    'email',
    'jobs',
    'limits',
    'mailer',
    'realtime',
    'runs',
    'storage',
    'switches',
  ].map(name =>
    kitOnly(
      config(`platform-${name}-conformance.test.ts`),
      `${KO}/platform/platform-${name}-conformance.test.ts`
    )
  ),
  check(config('plugins.test.ts'), [
    `${CHECKS}/config/plugins.test.ts`,
    `${KO}/plugin-rules.test.ts`,
    'packages/kit-core/tests/config/plugin-login-methods.test.ts',
  ]),
  check(config('roles-table.test.ts'), [
    `${CHECKS}/config/roles-table.test.ts`,
    'packages/kit-core/tests/config/roles-table.test.ts',
  ]),
  check(config('runtime-names.test.ts'), [
    `${CHECKS}/config/runtime-names.test.ts`,
    `${KO}/brand-config-defaults.test.ts`,
    'packages/kit-core/tests/config/runtime-names.test.ts',
  ]),
  check(config('shared-imports.test.ts'), [
    `${CHECKS}/config/shared-imports.test.ts`,
    `${KO}/shared-imports-rules.test.ts`,
  ]),
  check(config('test-tiers.test.ts'), `${CHECKS}/config/test-tiers.test.ts`),
  check(config('testkit-alias.test.ts'), `${CHECKS}/config/testkit-alias.test.ts`),
  check(config('theme-names.test.ts'), `${CHECKS}/config/theme-agreement.test.ts`),
  check(config('tool-egress.test.ts'), [
    `${CHECKS}/config/tool-egress.test.ts`,
    `${KO}/tool-egress-script.test.ts`,
    'packages/kit-ai/tests/config/tool-egress.test.ts',
  ]),
  check(config('tool-governance.test.ts'), [
    `${CHECKS}/config/tool-governance.test.ts`,
    'packages/kit-ai/tests/config/tool-governance.test.ts',
    'packages/kit-tools/tests/config/plugin-check-governance.test.ts',
  ]),
  check(config('ui-bundle.test.ts'), `${CHECKS}/config/ui-bundle.test.ts`),
  check(config('ui-shell-csp.test.ts'), `${CHECKS}/config/ui-shell-csp.test.ts`),
  check(config('ui-single-copy.test.ts'), [
    `${CHECKS}/config/ui-single-copy.test.ts`,
    'packages/kit-tools/tests/config/single-copy.test.ts',
  ]),
  check(config('ui-sources.test.ts'), `${CHECKS}/config/ui-sources.test.ts`),
  check(config('units.test.ts'), `${CHECKS}/config/units.test.ts`),
  check(
    config('unscoped-allowlist.test.ts'),
    [
      `${CHECKS}/config/unscoped-allowlist.test.ts`,
      'packages/kit-tools/tests/config/unscoped.test.ts',
    ],
    { key: 'unscopedAllowlist', from: [{ constant: 'APP_UNSCOPED_ALLOWLIST' }] }
  ),
  check(config('wrangler-parity.test.ts'), [
    `${CHECKS}/config/wrangler-parity.test.ts`,
    'packages/kit-tools/tests/config/plugin-resources-parity.test.ts',
  ]),
  // The kit's scaffold tests left in config (§1c, KIT-SCAFFOLD).
  kitOnly(config('agent-directory.test.ts'), [
    `${KO}/config/agent-directory.test.ts`,
    'packages/kit-agents/tests/config/agent-directory.test.ts',
  ]),
  kitOnly(config('agent-docs-rule-globs.test.ts'), `${KO}/kit-tools/agent-docs-rule-globs.test.ts`),
  kitOnly(config('agent-replay-script.test.ts'), `${KO}/config/agent-replay-script.test.ts`),
  kitOnly(config('app-prompts.test.ts'), `${KO}/config/app-prompts.test.ts`),
  kitOnly(config('bindings-registry.test.ts'), [
    `${KO}/config/bindings-registry.test.ts`,
    'packages/kit-core/tests/config/dispatch-bindings.test.ts',
  ]),
  kitOnly(config('guidance-split.test.ts'), [
    `${KO}/config/guidance-split.test.ts`,
    `${KO}/kit-tools/guard-guidance-paths.test.ts`,
  ]),
  pkg(config('plugin-list-agents.test.ts'), 'packages/kit-sdk/tests/config/list-agents.test.ts'),
  kitOnly(config('plugin-ui-kit-graph.test.ts'), `${KO}/config/plugin-ui-kit-graph.test.ts`),
  pkg(config('run-timeline.test.ts'), [
    'packages/kit-ui/tests/config/run-timeline.test.ts',
    'packages/kit-ui/tests/config/run-fields.test.ts',
    `${KO}/agent-forms.test.ts`,
  ]),
  pkg(config('seed-accounts.test.ts'), [
    'packages/kit-tools/tests/config/seed-accounts.test.ts',
    `${KO}/seed-entry.test.ts`,
  ]),
  kitOnly(config('ui-shell-identity.test.ts'), `${KO}/config/ui-shell-identity.test.ts`),
  kitOnly(config('units-import-order.test.ts'), [
    `${KO}/config/units-import-order.test.ts`,
    'packages/kit-core/tests/config/units-import-order.test.ts',
  ]),
  // The UI tests (§1d).
  ...UI_SCAFFOLD.map(name => kitOnly(ui(name), `${KO}/ui/${name}`)),
  kitOnly(ui('run-agent-modal-callers.test.tsx'), `${KO}/ui/run-agent-modal.test.tsx`),
  kitOnly(ui('ui-entry-load-order.test.ts'), `${KO}/config/ui-entry-load-order.test.ts`),
  check(ui('contrast.test.ts'), [
    `${CHECKS}/config/contrast.test.ts`,
    'packages/kit-testkit/tests/config/theme-alias.test.ts',
    'packages/kit-ui/tests/config/kit-css-layers.test.ts',
  ]),
  check(ui('kit-tokens.test.ts'), [
    `${CHECKS}/config/kit-tokens.test.ts`,
    'packages/kit-ui/tests/config/kit-tokens.test.ts',
  ]),
  ...['assembly-fixtures.tsx', 'home-summary.ts', 'mcp.ts'].map(name =>
    row(ui(`helpers/${name}`), 'harness', `${KO}/ui/helpers/${name}`)
  ),
])

const BY_PATH = new Map(MOVED_TESTS.map(r => [r.from, r]))

/** The row for a scaffold path the release no longer ships, or null. */
export function movedTest(rel) {
  return BY_PATH.get(rel) ?? null
}

const code = s => `\`${s}\``
const packageOf = to => /^packages\/([^/]+)\//.exec(to)?.[1] ?? null

/** Where each half went, in words. */
function homes(r) {
  return r.to
    .map(to => {
      if (to.startsWith(`${CHECKS}/`)) return `the kit check ${code(to)} (it runs in every app)`
      if (to.startsWith(`${KO}/`)) return `the kit's own test ${code(to)} (kit-only)`
      const id = packageOf(to)
      if (r.as === 'harness') return code(to)
      return `${id}'s own test ${code(to)} (\`pnpm test --kit ${id}\`)`
    })
    .join('; ')
}

/**
 * The report's why for a moved file: where it went, and, for a copy the app edited (kept), what
 * to do with it. Null for a path this release did not move.
 * @param {string} rel
 * @param {{ kept: boolean }} options
 */
export function movedTestWhy(rel, { kept }) {
  const r = movedTest(rel)
  if (!r) return null
  const lead =
    r.as === 'harness'
      ? `kit 1.6 moved this harness of a kit test to ${homes(r)}`
      : `kit 1.6 moved this test out of the app's gate: now ${homes(r)}`
  if (!kept) return lead
  const exemptions = r.input
    ? `your exemptions to ${code(KIT_CHECKS_FILE)} ${code(r.input.key)} (the upgrade carries the ones it can read: see the items first)`
    : `your exemptions to ${code(KIT_CHECKS_FILE)}`
  const own = `move your own cases to a test of your own under ${code('apps/web/tests/')}`
  const todo =
    r.as === 'check'
      ? `${own}, ${exemptions}, then delete this copy (until then it runs beside the kit check, frozen at the old kit)`
      : r.as === 'kit-only'
        ? `it tests the kit's own scaffold, so an edit made only to pass it is no longer needed; ${own}, then delete this copy`
        : r.as === 'package'
          ? `it tests a kit package's own behaviour; ${own}, then delete this copy`
          : `no kit test reads it now; move what your own tests use into a helper of your own, then delete this copy`
  return `${lead}. The app changed it, so it was kept: ${todo}`
}

// ------------------------------------------------------------------ reading object literals

/**
 * The index just past the string, template or comment starting at `i`, or -1 when `i` starts none.
 * A template's `${…}` is walked as code.
 */
function skipLexeme(text, i) {
  const c = text[i]
  if (c === '/' && text[i + 1] === '/') {
    const end = text.indexOf('\n', i)
    return end === -1 ? text.length : end
  }
  if (c === '/' && text[i + 1] === '*') {
    const end = text.indexOf('*/', i + 2)
    return end === -1 ? text.length : end + 2
  }
  if (c === "'" || c === '"') {
    let j = i + 1
    while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1
    return j + 1
  }
  if (c === '`') {
    let j = i + 1
    while (j < text.length && text[j] !== '`') {
      if (text[j] === '\\') j += 2
      else if (text[j] === '$' && text[j + 1] === '{') j = matchClose(text, j + 1) + 1
      else j += 1
    }
    return j + 1
  }
  return -1
}

/** The index of the bracket closing the one at `open` (`{`, `[`, `(`), or -1. */
function matchClose(text, open) {
  const pairs = { '{': '}', '[': ']', '(': ')' }
  const stack = [pairs[text[open]]]
  let i = open + 1
  while (i < text.length) {
    const skipped = skipLexeme(text, i)
    if (skipped !== -1) {
      i = skipped
      continue
    }
    const c = text[i]
    if (pairs[c]) stack.push(pairs[c])
    else if (c === stack[stack.length - 1]) {
      stack.pop()
      if (stack.length === 0) return i
    }
    i += 1
  }
  return -1
}

/** Code with its comments blanked to spaces (offsets kept), so a regex never matches inside one. */
function blankComments(text) {
  let out = ''
  let i = 0
  while (i < text.length) {
    const end = skipLexeme(text, i)
    if (end === -1) {
      out += text[i]
      i += 1
      continue
    }
    const piece = text.slice(i, end)
    out += piece.startsWith('//') || piece.startsWith('/*') ? piece.replace(/[^\n]/g, ' ') : piece
    i = end
  }
  return out
}

/** The `{` … `}` span of a source's declaration, or null when the file declares none. */
function sourceSpan(text, source) {
  const code = blankComments(text)
  const re = source.constant
    ? new RegExp(`\\b(?:const|let|var)\\s+${source.constant}\\b[^=;]*=\\s*`, 'g')
    : new RegExp(`(?:^|[{,\\s])${source.property}\\s*:\\s*`, 'g')
  const m = re.exec(code)
  if (!m) return null
  const open = m.index + m[0].length
  if (code[open] !== '{')
    return { error: `${source.constant ?? source.property} is not an object literal` }
  const close = matchClose(code, open)
  if (close === -1) return { error: `${source.constant ?? source.property} does not close` }
  return { open, close }
}

const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' }

/** A string literal's value (`'…'`, `"…"`, or a template with no `${`). */
function stringValue(lexeme) {
  const body = lexeme.slice(1, -1)
  if (lexeme[0] === '`' && /(^|[^\\])\$\{/.test(body)) return null
  return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r?\n|.)/g, (_, e) => {
    if (e.startsWith('u{')) return String.fromCodePoint(Number.parseInt(e.slice(2, -1), 16))
    if (e[0] === 'u' && e.length === 5) return String.fromCharCode(Number.parseInt(e.slice(1), 16))
    if (e[0] === 'x' && e.length === 3) return String.fromCharCode(Number.parseInt(e.slice(1), 16))
    if (e === '\n' || e === '\r\n') return ''
    return ESCAPES[e] ?? e
  })
}

/**
 * The entries of the object literal `text.slice(open, close + 1)`: `[{ name, value }]`, each value a
 * string or (one level down) an object of strings, or `{ error }` for anything else.
 */
function readEntries(text, open, close) {
  const entries = []
  let i = open + 1
  const ws = () => {
    for (;;) {
      while (i < close && /\s/.test(text[i])) i += 1
      if (text.startsWith('//', i) || text.startsWith('/*', i)) i = skipLexeme(text, i)
      else return
    }
  }
  const str = () => {
    if (!/['"`]/.test(text[i])) return null
    const end = skipLexeme(text, i)
    const value = stringValue(text.slice(i, end))
    if (value == null) return null
    i = end
    return value
  }
  /** A string, or strings joined with `+`. */
  const strings = () => {
    let value = str()
    if (value == null) return null
    for (;;) {
      const at = i
      ws()
      if (text[i] !== '+') {
        i = at
        return value
      }
      i += 1
      ws()
      const next = str()
      if (next == null) return null
      value += next
    }
  }
  const key = () => {
    const quoted = str()
    if (quoted != null) return quoted
    const m = /^[A-Za-z_$][\w$]*/.exec(text.slice(i, close))
    if (!m) return null
    i += m[0].length
    return m[0]
  }
  for (;;) {
    ws()
    if (i >= close) return entries
    const name = key()
    if (name == null)
      return { error: `an entry it cannot read at ${JSON.stringify(text.slice(i, i + 30))}` }
    ws()
    if (text[i] !== ':') return { error: `the entry ${JSON.stringify(name)} has no plain value` }
    i += 1
    ws()
    let value
    if (text[i] === '{') {
      const end = matchClose(text, i)
      const inner = readEntries(text, i, end)
      if ('error' in inner) return inner
      if (inner.some(e => typeof e.value !== 'string')) {
        return { error: `the entry ${JSON.stringify(name)} nests too deep` }
      }
      value = Object.fromEntries(inner.map(e => [e.name, e.value]))
      i = end + 1
    } else {
      value = strings()
      if (value == null) {
        return { error: `the entry ${JSON.stringify(name)} is not a string literal` }
      }
    }
    entries.push({ name, value })
    ws()
    if (text[i] === ',') i += 1
    else if (i < close) return { error: `an entry it cannot read after ${JSON.stringify(name)}` }
  }
}

/** The entries one source declares in `text`: `[]` when it declares none. */
function entriesOf(text, source) {
  const span = sourceSpan(text, source)
  if (!span) return []
  if ('error' in span) return span
  return readEntries(blankComments(text), span.open, span.close)
}

/**
 * The exemptions a kept copy holds that its base release's file did not: `{ key, entries }`
 * (`entries` `[{ name, value }]`, empty when the app added none), `{ key, error }` when a source
 * cannot be read as plain entries, or null for a row with no input.
 * @param {MovedTest} r
 * @param {string} appText the app's copy
 * @param {string | null} baseText the base release's file (null when it cannot be read)
 */
export function ownExemptions(r, appText, baseText) {
  if (!r.input) return null
  const key = r.input.key
  const entries = []
  for (const source of r.input.from) {
    const app = entriesOf(appText, source)
    if ('error' in app) return { key, error: app.error }
    const base = baseText == null ? [] : entriesOf(baseText, source)
    const kits = new Set('error' in base ? [] : base.map(e => e.name))
    for (const e of app) {
      if (!kits.has(e.name) && !entries.some(x => x.name === e.name)) entries.push(e)
    }
  }
  return { key, entries }
}

// ------------------------------------------------------------------ writing kit-checks.ts

/** A string as Biome writes one: single quotes, unless the text holds one and no double. */
function quote(s) {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'"
  const body = s
    .replaceAll('\\', '\\\\')
    .replaceAll(q, `\\${q}`)
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r')
    .replaceAll('\t', '\\t')
    .replaceAll(' ', '\\u2028')
    .replaceAll(' ', '\\u2029')
  return `${q}${body}${q}`
}

const valueText = v =>
  typeof v === 'string'
    ? quote(v)
    : `{ ${Object.entries(v)
        .map(([k, x]) => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : quote(k)}: ${quote(x)}`)
        .join(', ')} }`

/** The top-level properties of the object `text[open..close]`: `[{ name, open, close }]` of each value. */
function properties(text, open, close) {
  const out = []
  let i = open + 1
  /** Past the value starting at `i`: to the next top-level `,` or the object's close. */
  const valueEnd = () => {
    while (i < close && text[i] !== ',') {
      const skipped = skipLexeme(text, i)
      if (skipped !== -1) i = skipped
      else if ('{[('.includes(text[i])) i = matchClose(text, i) + 1
      else i += 1
    }
  }
  while (i < close) {
    while (i < close && /[\s,]/.test(text[i])) i += 1
    if (i >= close) break
    const m = /^(?:(['"])([^'"\\]*)\1|([A-Za-z_$][\w$]*))\s*:\s*/.exec(text.slice(i, close))
    if (!m) {
      valueEnd()
      continue
    }
    const at = i + m[0].length
    i = at
    const end = '{['.includes(text[at]) ? matchClose(text, at) : -1
    valueEnd()
    out.push({ name: m[2] ?? m[3], open: at, close: end === -1 ? i - 1 : end })
  }
  return out
}

/** `text` with `insert` placed before the `}` at `close`, a comma after the last entry if needed. */
function beforeClose(text, open, close, insert) {
  let end = close
  while (end > open + 1 && /\s/.test(text[end - 1])) end -= 1
  const last = text[end - 1]
  const comma = last === '{' || last === ',' ? '' : ','
  const tail = text.slice(end, close)
  return `${text.slice(0, end)}${comma}${insert}${tail.includes('\n') ? tail : '\n'}${text.slice(close)}`
}

/**
 * `kit-checks.ts`'s text with each move's entries under its key: a key the file has gains the
 * entries it lacks, a key it has not is added. Each group carries a comment naming the file it was
 * carried from. `{ error }` when the file has no `defineKitChecks({ … })` to write into.
 * @param {string} text
 * @param {{ key: string, from: string, entries: { name: string, value: unknown }[] }[]} moves
 * @returns {{ text: string } | { error: string }}
 */
export function withKitChecks(text, moves) {
  let out = text
  for (const move of moves) {
    const code = blankComments(out)
    const call = /\bdefineKitChecks\s*\(\s*/.exec(code)
    if (!call || code[call.index + call[0].length] !== '{') {
      return { error: `${KIT_CHECKS_FILE} has no \`defineKitChecks({ … })\` to write into` }
    }
    const open = call.index + call[0].length
    const close = matchClose(code, open)
    if (close === -1) return { error: `${KIT_CHECKS_FILE} does not parse` }
    const comment = `// carried from ${move.from} by the 1.6 upgrade`
    const existing = properties(code, open, close).find(p => p.name === move.key)
    if (existing && code[existing.open] === '{') {
      const have = readEntries(code, existing.open, existing.close)
      const names = new Set('error' in have ? [] : have.map(e => e.name))
      const fresh = move.entries.filter(e => !names.has(e.name))
      if (fresh.length === 0) continue
      const lines = fresh.map(e => `\n    ${quote(e.name)}: ${valueText(e.value)},`).join('')
      out = beforeClose(out, existing.open, existing.close, `\n    ${comment}${lines}`)
      continue
    }
    if (existing) return { error: `${KIT_CHECKS_FILE} \`${move.key}\` is not an object literal` }
    const lines = move.entries.map(e => `\n    ${quote(e.name)}: ${valueText(e.value)},`).join('')
    out = beforeClose(out, open, close, `\n  ${comment}\n  ${move.key}: {${lines}\n  },`)
  }
  return { text: out }
}

/** The entries of `key` in a `kit-checks.ts` text (for a test reading what was written), or null. */
export function kitChecksEntries(text, key) {
  const code = blankComments(text)
  const call = /\bdefineKitChecks\s*\(\s*/.exec(code)
  if (!call) return null
  const open = call.index + call[0].length
  const close = matchClose(code, open)
  const prop = properties(code, open, close).find(p => p.name === key)
  if (!prop || code[prop.open] !== '{') return null
  const entries = readEntries(code, prop.open, prop.close)
  return 'error' in entries ? null : Object.fromEntries(entries.map(e => [e.name, e.value]))
}
