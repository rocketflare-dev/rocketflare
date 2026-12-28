/**
 * Porting-note steps the upgrade does itself, in files it otherwise leaves to the app: a toml that
 * carries the app's ids, an app-owned `src/kit.ts`. Each edit belongs to the release whose note
 * asks for it, and is made only where the lines it anchors on are still the kit's: an app whose
 * lines differ keeps the step, for a person. The step is then listed as done in the report, and a
 * scaffold file whose whole kit change the edits make is no longer listed as one to carry by hand.
 *
 * An edit is `{ id, version, step, files, what, apply }`: `step` matches the text of the step in
 * release `version`'s "How to apply" that the edit does; `apply(text, ctx)` answers
 * `{ state: 'applied', text }`, `{ state: 'present' }` (the app has it already) or
 * `{ state: 'differs', why }`; `ctx.path` is the file's, `ctx.before` the app's text before the upgrade, `ctx.kept` the files the
 * app changed and the release no longer ships, which stay.
 * An edit with `keeps` puts back something of the app's, so it runs on a file the plan writes whole
 * too. Only an exact anchored edit belongs here;
 * anything that reads the app's intent is a person's step.
 */

const TOMLS = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']
const KIT_TS = 'apps/web/src/kit.ts'
const APP_PROMPTS = 'apps/web/src/app-prompts.ts'
const CONFIG_TS = 'apps/web/src/config.ts'

const count = (text, needle) => text.split(needle).length - 1

/** The lines 1.3.0 added to `run_worker_first`, after the kit's last OAuth discovery pattern. */
const WORKER_FIRST_ANCHOR = '  "/.well-known/openid-configuration/*",\n'
const WORKER_FIRST_INTERNAL = [
  "  # The Worker's internal routes: the relay's POST /__internal/dispatch over the SELF service",
  '  # binding (below). Without these the asset router answers every relayed job and cron',
  '  # tick with 405 before the Worker runs.',
  '  "/__internal",',
  '  "/__internal/*",',
  '',
].join('\n')

/** `/__internal` and `/__internal/*` in `[assets] run_worker_first` (1.3.0). */
export function workerFirstInternal(text) {
  const list = text.match(/^run_worker_first = \[\n([\s\S]*?)^\]/m)
  if (!list) return { state: 'differs', why: 'no `run_worker_first = [` list over several lines' }
  const body = list[1]
  const has = p => new RegExp(`^\\s*"${p.replace(/[*/]/g, '\\$&')}",?\\s*(?:#.*)?$`, 'm').test(body)
  if (has('/__internal') && has('/__internal/*')) return { state: 'present' }
  if (has('/*')) {
    return {
      state: 'differs',
      why: 'its `run_worker_first` sends every path to the Worker already',
    }
  }
  if (has('/__internal') || has('/__internal/*'))
    return { state: 'differs', why: 'it holds one of the two patterns' }
  if (count(body, WORKER_FIRST_ANCHOR) !== 1) {
    return { state: 'differs', why: `its list has no line \`${WORKER_FIRST_ANCHOR.trim()}\`` }
  }
  const start = list.index + list[0].indexOf(body)
  const at = start + body.indexOf(WORKER_FIRST_ANCHOR) + WORKER_FIRST_ANCHOR.length
  return { state: 'applied', text: `${text.slice(0, at)}${WORKER_FIRST_INTERNAL}${text.slice(at)}` }
}

const AI_IMPORT_BEFORE = "import { kitAiUnit } from '@rocketflare/kit-ai/unit'\n"
const AI_IMPORT_AFTER = "import { createKitAiUnit } from '@rocketflare/kit-ai/unit'\n"
const AI_UNIT_BEFORE = '\n  kitAiUnit,\n'
const AI_UNIT_AFTER = '\n  createKitAiUnit(appPrompts),\n'
const PROMPTS_IMPORT = "import { appPrompts } from './app-prompts'\n"

/**
 * `text` with `line` (one import) among its imports, before the first relative import whose
 * source sorts after `source`, else after the last import; Biome's import order for the kit's file.
 */
function withImport(text, line, source) {
  const lines = text.split('\n')
  let last = -1
  let before = -1
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    if (start === -1 && /^import\b/.test(lines[i])) start = i
    if (start === -1) continue
    const from =
      lines[i].match(/from\s+'([^']+)'\s*;?\s*$/) ?? lines[i].match(/^import\s+'([^']+)'/)
    if (!from) continue
    last = i
    if (before === -1 && from[1].startsWith('./') && from[1] > source) before = start
    start = -1
  }
  const at = before !== -1 ? before : last + 1
  return [...lines.slice(0, at), line.replace(/\n$/, ''), ...lines.slice(at)].join('\n')
}

/** `createKitAiUnit(appPrompts)` in the kit's unit list (1.4.0). */
export function kitAiAppPrompts(text, ctx = {}) {
  if (text.includes('createKitAiUnit(appPrompts)') && text.includes(PROMPTS_IMPORT)) {
    return { state: 'present' }
  }
  if (ctx.appPrompts === false) {
    return { state: 'differs', why: `\`${APP_PROMPTS}\` does not export \`appPrompts\`` }
  }
  if (count(text, AI_IMPORT_BEFORE) !== 1 || count(text, AI_UNIT_BEFORE) !== 1) {
    return { state: 'differs', why: "its kit-ai import or unit-list line is not the kit's" }
  }
  if ((text.match(/\bkitAiUnit\b/g) ?? []).length !== 2) {
    return { state: 'differs', why: 'it names `kitAiUnit` elsewhere too' }
  }
  if (/\bappPrompts\b/.test(text)) return { state: 'differs', why: 'it names `appPrompts` already' }
  const edited = text
    .replace(AI_IMPORT_BEFORE, AI_IMPORT_AFTER)
    .replace(AI_UNIT_BEFORE, AI_UNIT_AFTER)
  return { state: 'applied', text: withImport(edited, PROMPTS_IMPORT, './app-prompts') }
}

const MCP_IMPORT = "import { kitMcpUnit } from '@rocketflare/kit-mcp/unit'\n"
const MCP_UNIT = '\n  kitMcpUnit,\n'
const INTEGRATIONS_IMPORT =
  "import { kitIntegrationsUnit } from '@rocketflare/kit-integrations/unit'\n"

/** `kitIntegrationsUnit` in the kit's unit list, before `kitMcpUnit` (1.15.0). */
export function kitIntegrationsUnit(text) {
  const names = (text.match(/\bkitIntegrationsUnit\b/g) ?? []).length
  if (text.includes(INTEGRATIONS_IMPORT) && names >= 2) return { state: 'present' }
  if (names > 0) return { state: 'differs', why: 'it names `kitIntegrationsUnit` already' }
  if (count(text, MCP_IMPORT) !== 1 || count(text, MCP_UNIT) !== 1) {
    return { state: 'differs', why: "its kit-mcp import or `kitMcpUnit,` line is not the kit's" }
  }
  return {
    state: 'applied',
    text: text
      .replace(MCP_IMPORT, `${INTEGRATIONS_IMPORT}${MCP_IMPORT}`)
      .replace(MCP_UNIT, '\n  kitIntegrationsUnit,\n  kitMcpUnit,\n'),
  }
}

const MCP_CONFIG_IMPORT = "import { mcpConfig } from '@rocketflare/kit-mcp/config'\n"
const MCP_SLICE = '\n  mcpConfig,\n'
const INTEGRATIONS_CONFIG_IMPORT =
  "import { integrationsConfig } from '@rocketflare/kit-integrations/config'\n"
const INTEGRATIONS_SLICE = [
  '',
  '  // What an organisation that never chose starts with: `createIntegrationsConfig({',
  "  // INTEGRATIONS_MCP_SERVERS_DEFAULT: 'trusted_only' })` for AI tool connections, and",
  '  // `createMcpConfig({ MCP_ENABLED_DEFAULT: true })` for the MCP server, in place of these two.',
  '  integrationsConfig,',
  '',
].join('\n')

/** `integrationsConfig` among the config slices, before `mcpConfig` (1.15.0). */
export function integrationsConfigSlice(text) {
  if (/[iI]ntegrationsConfig/.test(text)) {
    return /\b(?:integrationsConfig|createIntegrationsConfig\()/.test(text) &&
      text.includes("'@rocketflare/kit-integrations/config'")
      ? { state: 'present' }
      : { state: 'differs', why: 'it names `integrationsConfig` already' }
  }
  if (count(text, MCP_CONFIG_IMPORT) !== 1 || count(text, MCP_SLICE) !== 1) {
    return {
      state: 'differs',
      why: "its kit-mcp config import or `mcpConfig,` line is not the kit's",
    }
  }
  return {
    state: 'applied',
    text: text
      .replace(MCP_CONFIG_IMPORT, `${INTEGRATIONS_CONFIG_IMPORT}${MCP_CONFIG_IMPORT}`)
      .replace(MCP_SLICE, `${INTEGRATIONS_SLICE}  mcpConfig,\n`),
  }
}

const DEV_VARS_EXAMPLE = 'apps/web/.dev.vars.example'
const FEATURES_DISABLED_TOML =
  'FEATURES_DISABLED = ""                 # Feature flags off here for everyone, whatever Admin says (e.g. "mcp,integrations")'
const FEATURES_DISABLED_DEV_VARS = [
  '# Feature flags this machine turns OFF for everyone, gated or not, whatever Admin → Feature flags',
  "# says (wrangler.toml's FEATURES_DISABLED otherwise applies here too), e.g. FEATURES_DISABLED=mcp",
  'FEATURES_DISABLED=',
].join('\n')

/**
 * `FEATURES_DISABLED` on the line after `FEATURES_ENABLED`, whatever the app set that to (1.15.0):
 * `= ""` with its comment in a toml, `=` under its comment in `.dev.vars.example`. The kit's added
 * line sits beside `FEATURES_ENABLED`, so an app that set its own value gets the toml as a
 * suggestion, and one toml without the var fails `wrangler-parity`. Present when the var is set
 * already (a clean merge carried the kit's line), so it never lands twice.
 */
export function featuresDisabledVar(text, ctx = {}) {
  if (/^FEATURES_DISABLED\s*=/m.test(text)) return { state: 'present' }
  const anchors = [...text.matchAll(/^FEATURES_ENABLED\s*=.*$/gm)]
  if (anchors.length !== 1) {
    return {
      state: 'differs',
      why:
        anchors.length === 0
          ? 'it sets no `FEATURES_ENABLED` on a line of its own'
          : 'it sets `FEATURES_ENABLED` more than once',
    }
  }
  const line = ctx.path === DEV_VARS_EXAMPLE ? FEATURES_DISABLED_DEV_VARS : FEATURES_DISABLED_TOML
  const at = anchors[0].index + anchors[0][0].length
  return { state: 'applied', text: `${text.slice(0, at)}\n${line}${text.slice(at)}` }
}

const VITEST_CONFIG = 'apps/web/vitest.config.ts'
const TESTKIT_ALIAS = /find: \/\^@testkit\\\/\(([^\n]*)\$\/,/g
const TESTKIT_ALIAS_ANCHOR = '@testkit\\/(integration|'

/**
 * `integrations` in the `@testkit` alias of `apps/web/vitest.config.ts` (1.15.0), so
 * `@testkit/integrations` resolves when a test runs: right after `integration` in the anchored
 * pattern. An app that kept its edited config as a suggestion otherwise fails `testkit-alias`.
 */
export function testkitIntegrationsAlias(text) {
  const patterns = [...text.matchAll(TESTKIT_ALIAS)]
  if (patterns.length !== 1) {
    return {
      state: 'differs',
      why:
        patterns.length === 0
          ? 'it has no `find: /^@testkit\\/(…)$/` alias'
          : 'it has more than one `@testkit` alias',
    }
  }
  if (/(?:^|\|)integrations[|)]/.test(patterns[0][1])) return { state: 'present' }
  if (count(text, TESTKIT_ALIAS_ANCHOR) !== 1) {
    return {
      state: 'differs',
      why: "its `@testkit` alias does not start with the kit's `integration`",
    }
  }
  return {
    state: 'applied',
    text: text.replace(TESTKIT_ALIAS_ANCHOR, '@testkit\\/(integration|integrations|'),
  }
}

/** The security audit's guide moved into its skill (1.13.0); the rename wrote the old path. */
export function securityGuidePath(text) {
  if (!text.includes('docs/SECURITY-AUDIT.md')) return { state: 'present' }
  return {
    state: 'applied',
    text: text.replaceAll('docs/SECURITY-AUDIT.md', '.claude/skills/rf-security/guide.md'),
  }
}

const SCOPE_MODE_LINE = /^TENANT_SCOPE_MODE\s*=.*$/m
const SCOPE_MODE_COMMENT = /^#\s*TENANT_SCOPE_MODE\s*=.*$/m

/**
 * The app's own `TENANT_SCOPE_MODE` line, kept (1.16.0). The kit's tomls turned the line into a
 * comment, whose default is `enforce` under `TENANCY_MODE = "multi"`: a line still as the kit once
 * shipped it merged into that comment without a conflict, which turned row-level security on in an
 * app that had it off. Turning it on is the app's decision (`docs/RLS.md`).
 */
export function ownTenantScopeMode(text, ctx = {}) {
  const own = ctx.before?.match(SCOPE_MODE_LINE)?.[0]
  if (!own || SCOPE_MODE_LINE.test(text)) return { state: 'present' }
  if (SCOPE_MODE_COMMENT.test(text)) {
    return { state: 'applied', text: text.replace(SCOPE_MODE_COMMENT, () => own) }
  }
  if (/^\[vars\]$/m.test(text)) {
    return { state: 'applied', text: text.replace(/^\[vars\]$/m, () => `[vars]\n${own}`) }
  }
  return { state: 'differs', why: 'it has no `[vars]` table to keep `TENANT_SCOPE_MODE` in' }
}

const OWN_SEARCH_PAGE = 'apps/web/src/ui/pages/documents/SearchPage.tsx'
const SEARCH_IMPORT = "const SearchPage = lazyPage(() => import('@/ui/pages/SearchPage'))\n"
const SEARCH_ROUTE = '    <Route path="/search" element={<SearchPage />} />\n'

/**
 * An edited `pages/documents/SearchPage.tsx` stays the page at `/search` (1.25.0). The release has a
 * page of its own at that address, and its `App.tsx` merges without a conflict: the app's page would
 * stay on disk with nothing routing to it. Its guard comes back with it.
 */
export function ownSearchPage(text, ctx = {}) {
  if (!ctx.kept?.has(OWN_SEARCH_PAGE)) return { state: 'present' }
  if (text.includes("'@/ui/pages/documents/SearchPage'") && !text.includes(SEARCH_IMPORT)) {
    return { state: 'present' }
  }
  if (count(text, SEARCH_IMPORT) !== 1 || count(text, SEARCH_ROUTE) !== 1) {
    return { state: 'differs', why: "its `/search` route is not the kit's" }
  }
  if (!text.includes('<RequireGuard guard={KNOWLEDGE_GUARD}>')) {
    return { state: 'differs', why: 'it has no `KNOWLEDGE_GUARD` route to copy the guard from' }
  }
  return {
    state: 'applied',
    text: text
      .replace(
        SEARCH_IMPORT,
        () =>
          "// This app's own search page, kept by the upgrade to 1.25.0. The kit's is `@/ui/pages/SearchPage`.\n" +
          "const SearchPage = lazyPage(() => import('@/ui/pages/documents/SearchPage'))\n"
      )
      .replace(SEARCH_ROUTE, () =>
        [
          '    <Route',
          '      path="/search"',
          '      element={',
          '        <RequireGuard guard={KNOWLEDGE_GUARD}>',
          '          <SearchPage />',
          '        </RequireGuard>',
          '      }',
          '    />',
          '',
        ].join('\n')
      ),
  }
}

export const ANCHORED_EDITS = Object.freeze([
  {
    id: 'worker-first-internal',
    version: '1.3.0',
    step: /^(?=[\s\S]*run_worker_first)(?=[\s\S]*"\/__internal")/,
    files: TOMLS,
    what: 'added `"/__internal"` and `"/__internal/*"` to `[assets] run_worker_first`',
    apply: workerFirstInternal,
  },
  {
    id: 'kit-ai-app-prompts',
    version: '1.4.0',
    step: /createKitAiUnit\(appPrompts\)/,
    files: [KIT_TS],
    what: '`createKitAiUnit(appPrompts)` in place of `kitAiUnit`, `appPrompts` imported from `./app-prompts`',
    apply: kitAiAppPrompts,
  },
  {
    id: 'security-guide-path',
    version: '1.13.0',
    step: /`SECURITY\.md`[\s\S]*rf-security\/guide\.md/,
    files: ['SECURITY.md'],
    what: '`.claude/skills/rf-security/guide.md` in place of `docs/SECURITY-AUDIT.md`',
    apply: securityGuidePath,
  },
  {
    id: 'kit-integrations-unit',
    version: '1.15.0',
    step: /`kitIntegrationsUnit` to `kitUnits`/,
    files: [KIT_TS],
    what: '`kitIntegrationsUnit` added to `kitUnits` before `kitMcpUnit`, imported from `@rocketflare/kit-integrations/unit`',
    apply: kitIntegrationsUnit,
  },
  {
    id: 'kit-integrations-config',
    version: '1.15.0',
    step: /`integrationsConfig`[\s\S]*to `slices`/,
    files: [CONFIG_TS],
    what: '`integrationsConfig` added to the config slices before `mcpConfig`, imported from `@rocketflare/kit-integrations/config`',
    apply: integrationsConfigSlice,
  },
  {
    id: 'features-disabled-var',
    version: '1.15.0',
    step: /Add `FEATURES_DISABLED = ""` to `\[vars\]`/,
    files: [...TOMLS, DEV_VARS_EXAMPLE],
    what: '`FEATURES_DISABLED` added after `FEATURES_ENABLED` in both tomls and `.dev.vars.example`',
    apply: featuresDisabledVar,
  },
  {
    id: 'testkit-integrations-alias',
    version: '1.15.0',
    step: /`integrations` to the `@testkit` alias/,
    files: [VITEST_CONFIG],
    what: '`integrations` added after `integration` in the `@testkit` alias of `apps/web/vitest.config.ts`',
    apply: testkitIntegrationsAlias,
  },
  {
    id: 'own-tenant-scope-mode',
    version: '1.16.0',
    // No step of the note: whether to turn row-level security on stays a person's to decide.
    step: /(?!)/,
    files: TOMLS,
    keeps: true,
    what: "the app's own `TENANT_SCOPE_MODE` line kept: row-level security changes only when the app changes it",
    apply: ownTenantScopeMode,
  },
  {
    id: 'own-search-page',
    version: '1.25.0',
    step: /Keep the app's own search page/,
    files: ['apps/web/src/ui/App.tsx'],
    keeps: true,
    what: "`/search` still opens the app's own `pages/documents/SearchPage.tsx`, which it had changed",
    apply: ownSearchPage,
  },
])
