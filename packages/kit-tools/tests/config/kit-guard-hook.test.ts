/**
 * The guard hook (`packages/kit-tools/bin/guard.mjs`) end to end, as Claude Code drives it: JSON on stdin,
 * JSON on stdout, in a throwaway git repository shaped like a RENAMED copy (`app != null`): the
 * kit's own checkout has `app: null`, so its core half is off there. The payloads are the ones
 * Claude Code sends for an `Edit` tool call. The decisions themselves are
 * unit-tested in `tests/config/kit-guard-lib.test.ts`; this proves the wiring: the state file
 * between calls, `git status` at Stop, the lint reading the file from disk.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../..')

const OWNERSHIP = {
  'kit-mcp': {
    mode: 'patch',
    kind: 'fix',
    reason: 'Fixes the tool list the MCP client reads on reconnect',
    since: '1.0.0',
  },
  'plugin-billing': {
    mode: 'eject',
    reason: 'The billing plugin is reshaped for this app’s own invoices',
    since: '1.0.0',
  },
}

let copy: string
let stateDir: string

const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(copy, rel)), { recursive: true })
  writeFileSync(path.join(copy, rel), text)
}

function hook(payload: Record<string, unknown>) {
  const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: stateDir }
  delete env.ROCKETFLARE_GUARD
  const result = spawnSync(
    process.execPath,
    [path.join(copy, 'packages/kit-tools/bin/guard.mjs')],
    {
      input: JSON.stringify({ session_id: 'e2e', cwd: copy, ...payload }),
      encoding: 'utf8',
      env,
    }
  )
  expect(result.status).toBe(0)
  return result.stdout.trim() === '' ? null : JSON.parse(result.stdout)
}

/** What Claude Code sends for an `Edit` tool call. */
const edit = (event: 'PreToolUse' | 'PostToolUse', rel: string) =>
  hook({
    hook_event_name: event,
    transcript_path: path.join(stateDir, 'transcript.jsonl'),
    permission_mode: 'default',
    tool_name: 'Edit',
    tool_input: {
      file_path: path.join(copy, rel),
      old_string: 'export const',
      new_string: 'export const',
      replace_all: false,
    },
  })

beforeAll(() => {
  copy = mkdtempSync(path.join(tmpdir(), 'kit-guard-copy-'))
  stateDir = mkdtempSync(path.join(tmpdir(), 'kit-guard-state-'))
  cpSync(path.join(REPO_ROOT, 'packages/kit-tools'), path.join(copy, 'packages/kit-tools'), {
    recursive: true,
    filter: src => !src.includes(`${path.sep}node_modules`),
  })
  write(
    '.rocketflare.json',
    `${JSON.stringify({ kit: { repo: 'https://example.test/kit.git' }, app: { slug: 'acme' }, guard: { enabled: true }, ownership: OWNERSHIP, surfaces: [] }, null, 2)}\n`
  )
  write('apps/web/src/api/index.ts', 'export const app = 1\n')
  write('packages/kit-core/src/db/client.ts', 'export const db = 1\n')
  write('packages/kit-mcp/src/tools.ts', 'export const tools = 1\n')
  // Plugin packages: installed and sealed (its own release manifest), installed and ejected, and
  // one the app wrote itself (no release manifest, no lock row).
  write('packages/plugin-orders/src/server.ts', 'export const orders = 1\n')
  write('packages/plugin-orders/release.json', '{ "format": 1 }\n')
  write('packages/plugin-billing/src/server.ts', 'export const billing = 1\n')
  write('packages/plugin-billing/release.json', '{ "format": 1 }\n')
  write('packages/plugin-mine/src/server.ts', 'export const mine = 1\n')
  write('apps/web/src/api/routes/members.ts', 'export const members = 1\n')
  write('apps/web/src/api/routes/tenant.ts', 'export const tenant = 1\n')
  write('docs/plugin-api.md', '# generated\n')
  write(
    'apps/web/src/ui/pages/Thing.tsx',
    'export const Thing = () => <div className="bg-base-200" />\n'
  )
  const git = (...args: string[]) => execFileSync('git', args, { cwd: copy, stdio: 'ignore' })
  git('init', '-q')
  git('add', '-A')
  git('-c', 'user.email=t@example.test', '-c', 'user.name=t', 'commit', '-qm', 'copy')
}, 30_000)

afterAll(() => {
  rmSync(copy, { recursive: true, force: true })
  rmSync(stateDir, { recursive: true, force: true })
})

describe('the guard in a renamed copy', () => {
  it('tells the session what it does', () => {
    const out = hook({ hook_event_name: 'SessionStart', source: 'startup' })
    expect(out.hookSpecificOutput.hookEventName).toBe('SessionStart')
    expect(out.hookSpecificOutput.additionalContext).toContain('pnpm kit:own')
  })

  it('refuses an edit to a sealed package every time, with the three commands for the path', () => {
    const rel = 'packages/kit-core/src/db/client.ts'
    for (const attempt of [1, 2]) {
      const out = edit('PreToolUse', rel)
      expect(out.hookSpecificOutput.permissionDecision, `attempt ${attempt}`).toBe('deny')
      const reason = out.hookSpecificOutput.permissionDecisionReason
      expect(reason).toContain(`${rel} is part of the sealed kit-core package`)
      expect(reason).toContain('pnpm kit:own kit-core/src/db/client.ts copy-out')
      expect(reason).toContain('pnpm kit:own kit-core patch --reason "…"')
      expect(reason).toContain('pnpm kit:own kit-core eject --reason "…"')
      expect(reason).toContain('tenantIsolation()')
    }
  })

  it('refuses the same edit however the path is spelled: `..`, a symlink into the package, another case', () => {
    symlinkSync(path.join(copy, 'packages/kit-core/src'), path.join(copy, 'apps/web/src/core-link'))
    const deny = (file: string) =>
      hook({
        hook_event_name: 'PreToolUse',
        tool_name: 'Edit',
        tool_input: { file_path: file, old_string: 'a', new_string: 'b' },
      })?.hookSpecificOutput?.permissionDecision
    expect(deny(path.join(copy, 'apps/../packages/kit-core/src/db/client.ts'))).toBe('deny')
    expect(deny(path.join(copy, 'apps/web/src/core-link/db/client.ts'))).toBe('deny')
    expect(deny(path.join(copy, 'apps/web/src/core-link/db/new.ts'))).toBe('deny')
    // On a case-insensitive disk (macOS, Windows) `Packages/Kit-Core` is the package.
    const folded = path.join(copy, 'Packages/Kit-Core/src/db/client.ts')
    if (existsSync(folded)) expect(deny(folded)).toBe('deny')
    rmSync(path.join(copy, 'apps/web/src/core-link'))
  })

  it('refuses an edit to an installed plugin package, naming kit:own plugin-<id>', () => {
    const rel = 'packages/plugin-orders/src/server.ts'
    for (const attempt of [1, 2]) {
      const out = edit('PreToolUse', rel)
      expect(out.hookSpecificOutput.permissionDecision, `attempt ${attempt}`).toBe('deny')
      const reason = out.hookSpecificOutput.permissionDecisionReason
      expect(reason).toContain(`${rel} is part of the sealed plugin-orders package`)
      expect(reason).toContain('pnpm kit:own plugin-orders/src/server.ts copy-out')
      expect(reason).toContain('pnpm kit:own plugin-orders patch --reason "…"')
      expect(reason).toContain('pnpm kit:own plugin-orders eject --reason "…"')
    }
    // Its release manifest too: a hand edit there is caught by the lock's hash, refused here first.
    expect(
      edit('PreToolUse', 'packages/plugin-orders/release.json').hookSpecificOutput
        .permissionDecision
    ).toBe('deny')
  })

  it("is silent for a plugin package the app ejected, and for the app's own plugin", () => {
    expect(edit('PreToolUse', 'packages/plugin-billing/src/server.ts')).toBeNull()
    expect(edit('PreToolUse', 'packages/plugin-mine/src/server.ts')).toBeNull()
    expect(edit('PreToolUse', 'packages/plugin-mine/src/new.ts')).toBeNull()
  })

  it('is silent for a package ownership opens for a patch', () => {
    expect(edit('PreToolUse', 'packages/kit-mcp/src/tools.ts')).toBeNull()
  })

  it('pauses the first edit to steered scaffold with the seam, then lets the retry through', () => {
    const first = edit('PreToolUse', 'apps/web/src/api/index.ts')
    expect(first.hookSpecificOutput.permissionDecision).toBe('deny')
    const reason = first.hookSpecificOutput.permissionDecisionReason
    expect(reason).toContain('Before you make this edit')
    expect(reason).toContain('make it again; it will go through')
    expect(edit('PreToolUse', 'apps/web/src/api/index.ts')).toBeNull()
  })

  it("pauses an edit to a kit route file, and leaves an app's own new route alone", () => {
    const first = edit('PreToolUse', 'apps/web/src/api/routes/members.ts')
    expect(first.hookSpecificOutput.permissionDecision).toBe('deny')
    expect(first.hookSpecificOutput.permissionDecisionReason).toContain('ServerPlugin.mounts')
    expect(edit('PreToolUse', 'apps/web/src/api/routes/members.ts')).toBeNull()
    expect(edit('PreToolUse', 'apps/web/src/api/routes/billing.ts')).toBeNull()
  })

  it('refuses a generated file, naming the command', () => {
    const out = edit('PreToolUse', 'docs/plugin-api.md')
    expect(out.hookSpecificOutput.permissionDecision).toBe('deny')
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('plugin-api-doc.mjs')
  })

  it('reviews a UI ban after the edit', () => {
    write(
      'apps/web/src/ui/pages/Thing.tsx',
      'export const Thing = () => <div className="bg-blue-50" />\n'
    )
    const out = edit('PostToolUse', 'apps/web/src/ui/pages/Thing.tsx')
    expect(out.hookSpecificOutput.hookEventName).toBe('PostToolUse')
    expect(out.hookSpecificOutput.additionalContext).toContain('palette-utility')
  })

  it('holds the Stop once for the ban and a sealed file changed through Bash, then lets it go', () => {
    write('packages/kit-core/src/db/client.ts', 'export const db = 2\n')
    write('packages/kit-mcp/src/tools.ts', 'export const tools = 2\n')
    const first = hook({ hook_event_name: 'Stop', stop_hook_active: false })
    expect(first.decision).toBe('block')
    expect(first.reason).toContain('palette-utility')
    expect(first.reason).toContain('packages/kit-core/src/db/client.ts')
    expect(first.reason).toContain('pnpm kit:verify')
    // The patched package is the app's to edit.
    expect(first.reason).not.toContain('packages/kit-mcp/src/tools.ts')
    expect(hook({ hook_event_name: 'Stop', stop_hook_active: true })).toBeNull()
    expect(hook({ hook_event_name: 'Stop', stop_hook_active: false })).toBeNull()
  })

  it("holds the Stop for a sealed plugin file changed through Bash, never for the app's own plugin", () => {
    write('packages/plugin-orders/src/server.ts', 'export const orders = 2\n')
    write('packages/plugin-mine/src/server.ts', 'export const mine = 2\n')
    write('packages/plugin-billing/src/server.ts', 'export const billing = 2\n')
    const first = hook({ hook_event_name: 'Stop', stop_hook_active: false, session_id: 'plugins' })
    expect(first.decision).toBe('block')
    expect(first.reason).toContain('packages/plugin-orders/src/server.ts')
    expect(first.reason).toContain('(kit-core, plugin-orders)')
    expect(first.reason).not.toContain('packages/plugin-mine')
    expect(first.reason).not.toContain('packages/plugin-billing')
  })

  it('stops steering once every package in the tree is ejected, and still refuses generated files', () => {
    const eject = {
      mode: 'eject',
      reason: 'This app owns every package as its own code',
      since: '1.0.0',
    }
    write(
      '.rocketflare.json',
      `${JSON.stringify({ kit: { repo: 'https://example.test/kit.git' }, app: { slug: 'acme' }, guard: { enabled: true }, ownership: { 'kit-core': eject, 'kit-mcp': eject, 'kit-tools': eject }, surfaces: [] }, null, 2)}\n`
    )
    const start = hook({ hook_event_name: 'SessionStart', source: 'startup', session_id: 'left' })
    expect(start.hookSpecificOutput.additionalContext).toContain('this app has left the kit')
    const pre = (rel: string) =>
      hook({
        hook_event_name: 'PreToolUse',
        session_id: 'left',
        tool_name: 'Edit',
        tool_input: { file_path: path.join(copy, rel), old_string: 'a', new_string: 'b' },
      })
    expect(pre('apps/web/src/api/index.ts')).toBeNull()
    expect(pre('packages/kit-core/src/db/client.ts')).toBeNull()
    expect(pre('docs/plugin-api.md')?.hookSpecificOutput.permissionDecision).toBe('deny')
    // Leaving the kit leaves an installed plugin sealed: it is released on its own clock.
    expect(pre('packages/plugin-orders/src/server.ts')?.hookSpecificOutput.permissionDecision).toBe(
      'deny'
    )
  })

  it('fails open on input it cannot read', () => {
    const result = spawnSync(
      process.execPath,
      [path.join(copy, 'packages/kit-tools/bin/guard.mjs')],
      {
        input: 'not json',
        encoding: 'utf8',
        env: { ...process.env, TMPDIR: stateDir },
      }
    )
    expect(result.status).toBe(0)
    expect(result.stdout).toBe('')
  })
})
