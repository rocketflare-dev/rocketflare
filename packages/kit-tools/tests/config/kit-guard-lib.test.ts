/**
 * The guard's decisions (`packages/kit-tools/src/guard/kit-guard-lib.mjs`, rules in
 * `kit-guard-rules.mjs`): which paths are generated, package files, open or steered; the package
 * note and when ownership silences it; the steer pause; and when a session's Stop is held. Every case
 * is built from fixtures (a manifest, a state, a finding list), so the suite never judges the
 * checkout it runs in and travels into every copy. The hook end to end, through stdin, is
 * `kit-guard-hook.test.ts`. The `config` project: no database.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { UiFinding } from '../../src/design/ui-lint.d.mts'
import {
  GUARD_RULES,
  SEALED_PACKAGE_GLOBS,
  SEAM_ADVICE,
} from '../../src/guard/internal/kit-guard-rules.mjs'
import {
  classifyGuardPath,
  guardSettings,
  normaliseState,
  packageNote,
  parsePorcelain,
  postToolDecision,
  preToolDecision,
  RETRY_LINE,
  sessionStartText,
  stateName,
  stopDecision,
  toRepoPath,
} from '../../src/guard/kit-guard-lib.mjs'
import { kitFile } from '../../src/repository/kit-files.mjs'

const REPO_ROOT = path.resolve(__dirname, '../../../..')
const COPY = {
  app: { slug: 'acme' },
  kit: { repo: 'https://github.com/x/kit.git' },
  ownership: {},
}
const ON = { lint: true, core: true }
const REASON = 'Adds the tenant region header the billing proxy reads'
const owning = (ownership: Record<string, unknown>) => ({ ...COPY, ownership })
/** One middleware file, as an `ownership` key (`<package>/<file>`) and as a repository path. */
const CORE = 'kit-core'
const CSRF = `${CORE}/src/http/middleware/csrf.ts`

const ban = (file: string): UiFinding => ({
  rule: 'palette-utility',
  severity: 'ban',
  file,
  line: 3,
  message: 'A Tailwind palette utility.',
  fix: 'A DaisyUI semantic class.',
})
const reflex = (file: string): UiFinding => ({
  ...ban(file),
  rule: 'hero-metric',
  severity: 'reflex',
})

const pre = (rel: string, manifest: object = COPY, state: unknown = null, exists = true) =>
  preToolDecision({ rel, manifest, state, settings: ON, exists })

describe('activation', () => {
  it('runs the core half only in a copy or when asked, and the lint wherever it is enabled', () => {
    expect(guardSettings({ app: null })).toEqual({ lint: true, core: false, left: false })
    expect(guardSettings({ app: null }, { ROCKETFLARE_GUARD: '1' })).toEqual({
      lint: true,
      core: true,
      left: false,
    })
    expect(guardSettings(COPY)).toEqual({ lint: true, core: true, left: false })
    expect(guardSettings({ ...COPY, guard: { enabled: false } })).toEqual({
      lint: false,
      core: false,
      left: false,
    })
    expect(guardSettings(COPY, { ROCKETFLARE_GUARD: '0' })).toEqual({
      lint: false,
      core: false,
      left: false,
    })
  })
})

describe('an app that has left the kit (every package ejected)', () => {
  const PACKAGES = ['kit-core', 'kit-ui']
  const eject = { mode: 'eject', reason: REASON, since: '1.0.0' }
  const ejecting = (ownership: Record<string, typeof eject>) => ({ ...COPY, ownership })
  const left = ejecting({ 'kit-core': eject, 'kit-ui': eject })
  const settings = guardSettings(left, {}, PACKAGES)

  it('is left only when every package in the tree is ejected, and only in a copy', () => {
    expect(settings).toEqual({ lint: true, core: true, left: true })
    expect(guardSettings(ejecting({ 'kit-core': eject }), {}, PACKAGES).left).toBe(false)
    const patched = ejecting({ 'kit-core': eject, 'kit-ui': { ...eject, mode: 'patch' } })
    expect(guardSettings(patched, {}, PACKAGES).left).toBe(false)
    expect(guardSettings(left, {}, []).left).toBe(false)
    expect(guardSettings({ ...left, app: null }, {}, PACKAGES).left).toBe(false)
  })

  it('stops steering scaffold, still refuses a generated file, and lets package edits through', () => {
    const decide = (rel: string) =>
      preToolDecision({ rel, manifest: left, state: null, settings, exists: true }).decision
    expect(decide('apps/web/src/api/index.ts')).toBeNull()
    expect(decide('apps/web/src/api/routes/members.ts')).toBeNull()
    expect(decide('packages/kit-core/src/http/middleware/csrf.ts')).toBeNull()
    expect(decide('docs/plugin-api.md')?.reason ?? '').toContain('is generated:')
  })

  it('says so at the start of a session, without the sealed text', () => {
    const text = sessionStartText(settings)
    expect(text).toContain('this app has left the kit')
    expect(text).toContain('still refuses hand edits to generated files')
    expect(text).not.toContain('are sealed')
  })
})

describe('the rules', () => {
  it('refuses generated files, seals the packages, opens the replaceable ones, steers scaffold', () => {
    expect(classifyGuardPath('apps/web/worker-configuration.d.ts').tier).toBe('generated')
    expect(classifyGuardPath('apps/web/migrations/meta/_journal.json').tier).toBe('generated')
    expect(classifyGuardPath('apps/web/src/plugins/server.ts').tier).toBe('generated')
    expect(classifyGuardPath('packages/kit-tools/release.json').tier).toBe('generated')
    expect(classifyGuardPath('packages/kit-core/src/db/client.ts').tier).toBe('sealed')
    expect(classifyGuardPath('packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs').tier).toBe(
      'sealed'
    )
    expect(classifyGuardPath('apps/web/src/ui/pages/Home.tsx').tier).toBe('open')
    expect(classifyGuardPath('apps/web/src/shared/theme-tokens.css').tier).toBe('open')
    expect(classifyGuardPath('apps/web/src/ui/theme.css').tier).toBe('open')
    expect(classifyGuardPath('apps/web/src/ui/index.css').tier).toBe('open')
    expect(classifyGuardPath('.rocketflare.json').tier).toBe('open')
    expect(classifyGuardPath('apps/web/src/api/index.ts').tier).toBe('steer')
    expect(classifyGuardPath('apps/web/src/api/routes/auth/cli.ts').rule?.id).toBe('auth-routes')
    expect(classifyGuardPath('apps/web/src/db/schema/kit.ts').rule?.id).toBe('plugin-seam')
    expect(classifyGuardPath('apps/web/src/billing/service.ts').tier).toBe('open')
    expect(classifyGuardPath('packages/shared/src/index.ts').tier).toBe('open')
  })

  it("seals every file of a package, its CLAUDE.md and README.md too, and plugins' packages by rule", () => {
    for (const p of [
      'packages/kit-core/CLAUDE.md',
      'packages/kit-core/src/db/CLAUDE.md',
      'packages/kit-ai/README.md',
      'packages/kit-ui/package.json',
      'packages/kit-mcp/tests/api/x.test.ts',
      // Plugins become packages later: the rule covers them already, with no change here.
      'packages/plugin-orders/src/index.ts',
      'packages/plugin-orders/CLAUDE.md',
    ])
      expect(classifyGuardPath(p).tier, p).toBe('sealed')
    expect(SEALED_PACKAGE_GLOBS).toEqual(['packages/kit-*/**', 'packages/plugin-*/**'])
  })

  it('opens every path of an example surface', () => {
    const manifest = {
      surfaces: [{ kind: 'example', paths: ['apps/web/src/api/routes/demo.ts'] }],
    }
    expect(classifyGuardPath('apps/web/src/api/routes/demo.ts', manifest).tier).toBe('open')
  })

  it('opens the app’s guidance and steers the kit’s to the app file beside it', () => {
    for (const p of [
      'CLAUDE.md',
      'apps/web/src/api/routes/CLAUDE.md',
      'apps/web/src/ui/CLAUDE.md',
      '.claude/rules/app/billing.md',
      'docs/app/CONCEPTS.md',
    ])
      expect(classifyGuardPath(p).rule?.id, p).toBe('app-guidance')
    for (const p of [
      'KIT.md',
      'apps/web/src/api/routes/KIT.md',
      '.claude/rules/kit/ui.md',
      '.claude/skills/rf-upgrade/SKILL.md',
      'docs/CONCEPTS.md',
      'SETUP.md',
    ])
      expect(classifyGuardPath(p).rule?.id, p).toBe('kit-guidance')
    const first = pre('apps/web/src/api/routes/KIT.md')
    expect(first.decision?.steer).toBe(true)
    expect(first.decision?.reason).toContain('below its `@KIT.md` line')
  })

  it('gives every generated rule a command, every steer rule a seam, every package path advice', () => {
    for (const rule of GUARD_RULES) {
      if (rule.tier === 'generated') expect(rule.regenerate, rule.id).toMatch(/\S/)
      if (rule.tier === 'steer') expect(rule.instead, rule.id).toMatch(/`|no seam/)
      expect(rule.why, rule.id).toMatch(/\S/)
    }
    for (const advice of SEAM_ADVICE) expect(advice.instead, advice.id).toMatch(/`/)
    // The last entry answers for every package file.
    expect(SEAM_ADVICE.at(-1)?.paths).toEqual([...SEALED_PACKAGE_GLOBS])
  })

  it('points the moved advice at paths that exist', () => {
    for (const advice of SEAM_ADVICE.slice(0, -1)) {
      for (const p of advice.paths) {
        const at = p.replace(/\/\*\*$/, '')
        expect(existsSync(path.join(REPO_ROOT, at)), `${advice.id}: ${at}`).toBe(true)
      }
    }
  })

  it('names only seams this checkout carries', () => {
    // The members a steer rule tells you to reach for must exist where it says they do: in the
    // SDK's plugin types, which `apps/web/src/plugins/types.ts` re-exports for published plugins.
    const types = path.join(REPO_ROOT, kitFile('kit-sdk/plugin-types'))
    const source = readFileSync(types, 'utf8')
    const members = new Set(
      [...GUARD_RULES, ...SEAM_ADVICE].flatMap(r =>
        [...(r.instead ?? '').matchAll(/`ServerPlugin\.(\w+)`/g)].map(m => m[1])
      )
    )
    for (const member of members) expect(source, member).toMatch(new RegExp(`\\b${member}\\??:`))
  })
})

describe('PreToolUse: a kit package file', () => {
  const rel = `packages/${CSRF}`

  it('pauses the first edit once with the note, then lets the retry through', () => {
    const first = pre(rel)
    expect(first.decision?.kind).toBe('deny')
    expect(first.decision?.steer).toBe(true)
    expect(first.state.steered).toContain(rel)
    const text = first.decision?.reason ?? ''
    expect(text).toBe(packageNote(rel, { repo: COPY.kit.repo }))
    expect(text).toContain(`${rel} is in the kit-core kit package. Editing it is allowed`)
    expect(text).toContain("`pnpm kit:upgrade`\nmerges the kit's later changes into your version")
    expect(text).toContain('Prefer the public API or the scaffold (docs/CONCEPTS.md §13).')
    // The middleware advice, looked up by the path.
    expect(text).toContain('the third element of a `ServerPlugin.mounts` entry')
    expect(text).toContain('`TEST_KIT_PACKAGES=kit-core pnpm test`')
    expect(text).toContain('https://github.com/x/kit/issues')
    expect(text).toContain(RETRY_LINE)
    expect(text).not.toContain('kit:own')
    expect(text).not.toContain('sealed')
    // The retry goes through; so does every later edit to the path in this session.
    expect(pre(rel, COPY, first.state).decision).toBeNull()
    // A new file in a package is noted too: it is a package edit.
    expect(pre('packages/kit-core/src/new.ts', COPY, null, false).decision?.steer).toBe(true)
  })

  it('gives the general advice where no specific one fits, and names a plugin package as one', () => {
    const text = packageNote('packages/kit-mcp/CLAUDE.md')
    expect(text).toContain("The package's own seams")
    expect(text).toContain('`TEST_KIT_PACKAGES=kit-mcp pnpm test`')
    expect(packageNote('packages/kit-ui/src/styles/kit.css')).toContain('theme.css')
    expect(packageNote('packages/plugin-orders/src/server.ts')).toContain(
      'in the plugin-orders plugin package'
    )
  })

  it('is silent for a package opened for a patch, or ejected; a copy-out record leaves the note', () => {
    expect(
      pre(
        rel,
        owning({ 'kit-core': { mode: 'patch', kind: 'fix', reason: REASON, since: '1.0.0' } })
      ).decision
    ).toBeNull()
    expect(
      pre(rel, owning({ 'kit-core': { mode: 'eject', reason: REASON, since: '1.0.0' } })).decision
    ).toBeNull()
    const copied = owning({
      [CSRF]: {
        mode: 'copy-out',
        to: 'apps/web/src/own/kit-core/http/middleware/csrf.ts',
        since: '1.0.0',
      },
    })
    expect(pre(rel, copied).decision?.steer).toBe(true)
    // The app's copy is the app's own file.
    expect(pre('apps/web/src/own/kit-core/http/middleware/csrf.ts', copied).decision).toBeNull()
    // Another package still gets the note.
    expect(
      pre(
        'packages/kit-ai/src/x.ts',
        owning({ 'kit-core': { mode: 'eject', reason: REASON, since: '1.0.0' } })
      ).decision?.steer
    ).toBe(true)
  })

  it('is off in the kit repository, unless ROCKETFLARE_GUARD=1 turns it on', () => {
    const kit = guardSettings({ app: null })
    expect(
      preToolDecision({ rel, manifest: { app: null }, state: null, settings: kit, exists: true })
        .decision
    ).toBeNull()
    const on = guardSettings({ app: null }, { ROCKETFLARE_GUARD: '1' })
    expect(
      preToolDecision({ rel, manifest: { app: null }, state: null, settings: on, exists: true })
        .decision?.kind
    ).toBe('deny')
  })
})

describe('PreToolUse: scaffold and generated files', () => {
  const rel = 'apps/web/src/api/index.ts'

  it('pauses the first edit to steered scaffold once with the seam, then lets the retry through', () => {
    const first = pre(rel)
    expect(first.decision?.kind).toBe('deny')
    expect(first.decision?.steer).toBe(true)
    expect(first.state.steered).toContain(rel)
    const text = first.decision?.reason ?? ''
    expect(text).toContain("It is your app's file, so editing it is fine and")
    expect(text).toContain('needs no record')
    expect(text).toContain('Before you make this edit')
    expect(text).toContain('ServerPlugin.mounts')
    expect(text).toContain(RETRY_LINE)
    expect(text).not.toContain('localEdits')
    expect(text).toContain('https://github.com/x/kit/issues')
    expect(pre(rel, COPY, first.state).decision).toBeNull()
  })

  it('is silent for a new file, an open path, and outside a copy', () => {
    expect(pre('apps/web/src/api/routes/auth/sso.ts', COPY, null, false).decision).toBeNull()
    expect(pre('apps/web/src/ui/pages/Home.tsx').decision).toBeNull()
    const kit = { lint: true, core: false }
    expect(
      preToolDecision({ rel, manifest: COPY, state: null, settings: kit, exists: true }).decision
    ).toBeNull()
  })

  it('refuses a generated path every time, naming the command', () => {
    const state = {
      v: 1,
      steered: ['docs/plugin-api.md'],
      post: {},
      stopBlocked: [],
      reflexAsked: [],
    }
    const { decision } = pre('docs/plugin-api.md', COPY, state)
    expect(decision?.kind).toBe('deny')
    expect(decision?.steer).toBeUndefined()
    expect(decision?.reason ?? '').toContain('is generated:')
    expect(decision?.reason ?? '').toContain('node packages/kit-tools/bin/plugin-api-doc.mjs')
  })

  it("steers the kit's own route files, not an app's own route", () => {
    const kitRoute = 'apps/web/src/api/routes/members.ts'
    expect(classifyGuardPath(kitRoute).rule?.id).toBe('kit-routes')
    expect(classifyGuardPath('apps/web/src/api/routes/billing.ts').tier).toBe('open')
    const { decision } = pre(kitRoute)
    expect(decision?.reason ?? '').toContain('ServerPlugin.mounts')
    expect(decision?.reason ?? '').toContain('docs/ADAPTING.md §3')
  })

  it('tells the session the packages may be edited, merged on upgrade, and how to run their tests', () => {
    const text = sessionStartText({ core: true })
    expect(text).toContain(
      'packages/kit-*) and installed plugin packages (packages/plugin-*) are the kit'
    )
    expect(text).toContain('An edit to a package file is allowed')
    expect(text).toContain('`pnpm kit:upgrade` merges')
    expect(text).toContain('TEST_KIT_PACKAGES=<package> pnpm test')
    expect(text).not.toContain('sealed')
    expect(text).not.toContain('kit:own')
    expect(text).not.toContain('localEdits')
    expect(sessionStartText({ core: false })).not.toContain('kit:upgrade')
  })
})

describe('PostToolUse', () => {
  it('reports findings, and stays quiet until they change', () => {
    const rel = 'apps/web/src/ui/pages/X.tsx'
    const first = postToolDecision({ rel, findings: [ban(rel)], state: null, settings: ON })
    expect(first.context).toContain('palette-utility')
    expect(first.context).toContain('Fix:')
    const again = postToolDecision({ rel, findings: [ban(rel)], state: first.state, settings: ON })
    expect(again.context).toBeNull()
    const clean = postToolDecision({ rel, findings: [], state: first.state, settings: ON })
    expect(clean.context).toBeNull()
  })
})

describe('Stop', () => {
  const ui = 'apps/web/src/ui/pages/X.tsx'
  const sealed = `packages/${CSRF}`
  const run = (
    changes: { status: string; path: string }[],
    manifest: object,
    state: unknown = null
  ) => stopDecision({ changes, manifest, findings: [], state, settings: ON, stopHookActive: false })

  it('holds once for a UI ban and lets the same bans go the second time', () => {
    const input = {
      changes: [{ status: ' M', path: ui }],
      manifest: COPY,
      settings: ON,
      stopHookActive: false,
    }
    const first = stopDecision({ ...input, findings: [ban(ui)], state: null })
    expect(first.block).toContain('palette-utility')
    const second = stopDecision({ ...input, findings: [ban(ui)], state: first.state })
    expect(second.block).toBeNull()
  })

  it('never holds for a reflex alone: it is a notice, asked once', () => {
    const input = {
      changes: [{ status: '??', path: ui }],
      manifest: COPY,
      settings: ON,
      stopHookActive: false,
    }
    const first = stopDecision({ ...input, findings: [reflex(ui)], state: null })
    expect(first.block).toBeNull()
    expect(first.notice).toMatch(/does the brief earn/)
    expect(stopDecision({ ...input, findings: [reflex(ui)], state: first.state }).notice).toBeNull()
  })

  it('never holds for package files changed through Bash: a notice, said once, naming the test command', () => {
    const changes = [
      { status: ' M', path: sealed },
      { status: '??', path: 'packages/kit-core/src/new.ts' },
      { status: ' D', path: 'packages/kit-ai/README.md' },
      { status: ' M', path: 'apps/web/src/api/index.ts' },
    ]
    const first = run(changes, COPY)
    expect(first.block).toBeNull()
    expect(first.notice).toContain(sealed)
    expect(first.notice).toContain('packages/kit-core/src/new.ts')
    expect(first.notice).toContain('packages/kit-ai/README.md')
    expect(first.notice).toContain('`pnpm kit:upgrade` merges')
    expect(first.notice).toContain('pnpm kit:verify')
    expect(first.notice).toContain('`TEST_KIT_PACKAGES=kit-core,kit-ai pnpm test`')
    // Scaffold is not a package.
    expect(first.notice).not.toContain('apps/web/src/api/index.ts')
    expect(run(changes, COPY, first.state).notice).toBeNull()
    const ejected = owning({
      'kit-core': { mode: 'eject', reason: REASON, since: '1.0.0' },
      'kit-ai': { mode: 'patch', kind: 'fix', reason: REASON, since: '1.0.0' },
    })
    expect(run(changes, ejected).notice).toBeNull()
    // Beside a hold, the notice rides along in the block.
    const withBan = stopDecision({
      changes: [...changes, { status: ' M', path: ui }],
      manifest: COPY,
      findings: [ban(ui)],
      state: null,
      settings: ON,
      stopHookActive: false,
    })
    expect(withBan.block).toContain('palette-utility')
    expect(withBan.block).toContain('Kit package files changed in this tree')
    expect(withBan.notice).toBeNull()
  })

  it('asks once for a reason on an ownership record that has a thin one, or is malformed', () => {
    const thin = owning({
      'kit-core': { mode: 'patch', kind: 'fix', reason: 'user asked', since: '1.0.0' },
    })
    const first = run([], thin)
    expect(first.block).toContain('ownership["kit-core"]: the reason must say')
    expect(first.block).toContain('show the records to the person')
    expect(run([], thin, first.state).block).toBeNull()
    expect(run([], owning({ 'kit-core': { mode: 'patch' } })).block).toContain(
      '.kind: fix or change'
    )
    expect(
      run([], owning({ 'kit-core': { mode: 'eject', reason: REASON, since: '1.0.0' } })).block
    ).toBeNull()
  })

  it('asks for a localEdits key to be converted', () => {
    expect(run([], { ...COPY, localEdits: [] }).block).toContain('pnpm kit:own')
  })

  it('honours stop_hook_active, and leaves the kit to its maintainers', () => {
    const active = stopDecision({
      changes: [{ status: ' M', path: sealed }],
      manifest: COPY,
      findings: [ban(ui)],
      state: null,
      settings: ON,
      stopHookActive: true,
    })
    expect(active.block).toBeNull()
    const kit = stopDecision({
      changes: [{ status: ' M', path: sealed }],
      manifest: { app: null },
      findings: [],
      state: null,
      settings: { lint: true, core: false },
      stopHookActive: false,
    })
    expect(kit.block).toBeNull()
  })
})

describe('plumbing', () => {
  it('reads git porcelain, including renames and quoted paths', () => {
    expect(parsePorcelain(' M a.ts\nR  old.ts -> new.ts\n?? "with space.tsx"\n')).toEqual([
      { status: ' M', path: 'a.ts' },
      { status: 'R ', path: 'new.ts' },
      { status: '??', path: 'with space.tsx' },
    ])
  })

  it('maps a tool path into the repository, and nothing outside it', () => {
    expect(toRepoPath(['/r', '/private/r'], '/private/r/apps/x.ts')).toBe('apps/x.ts')
    expect(toRepoPath('/r', '/elsewhere/x.ts')).toBeNull()
    expect(toRepoPath('/r', undefined)).toBeNull()
  })

  it('keeps a session id safe as a file name, and a corrupt state fresh', () => {
    expect(stateName('../../etc/passwd')).toBe('______etc_passwd.json')
    expect(normaliseState({ v: 99, steered: ['x'] }).steered).toEqual([])
  })
})
