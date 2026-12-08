/**
 * The carry fixture: `replantKit` extended with the files the mechanical carries read and write,
 * each the REAL text of this repository at two points: 0.51.4's (the old shape, tagged 0.51.0 in
 * the fixture) and this branch's committed HEAD (the 1.0 shape). The 0.x copy is renamed with the
 * PIN's own rename library (loaded from the fixture kit's git, as the inventory loads it), so it is
 * what that line's rename left (`<slug>-light` theme names included), then edited the way an app
 * is: a brand, a theme colour, an extra toml var and binding, CLI names, a hook, a `localEdits`
 * entry, an own domain registered in the assembly files, a migration.
 *
 * Every text comes from git (`git show <ref>:<path>`), never from the working tree, so the fixture
 * is the same in a host that installed other plugins into its checkout.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { formatJson } from '../../../../../packages/kit-tools/src/repository/json-format.mjs'
import {
  type Copy,
  cloneCopy,
  copyAt,
  gitIn,
  type Kit,
} from '../../../../../packages/kit-tools/tests/config/fixtures/upgrade-kit'
import { loadPinRename, pinTranslator } from '../../../../../scripts/replant/normalise.mjs'
import { replantAsync, replantKit } from './replant-kit'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..')
/**
 * Whether this checkout has the 0.51.4 tag the fixture reads. A shallow kit clone (a plugin's CI
 * clones the kit at depth 2) has not: the carry's tests then skip, saying so.
 */
export const HAS_OLD_RELEASE =
  spawnSync('git', ['rev-parse', '--verify', '--quiet', '0.51.4^{commit}'], { cwd: REPO_ROOT })
    .status === 0
/**
 * Each `<ref>:<path>`'s bytes, read by ONE `git cat-file --batch`: a `git show` per file costs a
 * process start over this repository's packs, and the fixture reads some fifty of them.
 */
function showAll(specs: readonly string[]): Map<string, Buffer> {
  const out = execFileSync('git', ['cat-file', '--batch'], {
    cwd: REPO_ROOT,
    input: `${specs.join('\n')}\n`,
    maxBuffer: 1 << 28,
  })
  const blobs = new Map<string, Buffer>()
  let at = 0
  for (const spec of specs) {
    const eol = out.indexOf(0x0a, at)
    const header = out.subarray(at, eol).toString('utf8')
    const size = /^[0-9a-f]+ blob (\d+)$/.exec(header)?.[1]
    if (size === undefined) throw new Error(`fixture: git cat-file ${spec}: ${header}`)
    blobs.set(spec, out.subarray(eol + 1, eol + 1 + Number(size)))
    at = eol + 1 + Number(size) + 1
  }
  return blobs
}

/** The 0.51.4 files the carries read, and their pin-shaped neighbours. */
const OLD_PATHS = [
  'scripts/lib/rename-lib.mjs',
  'scripts/lib/brand.mjs',
  'scripts/lib/contrast.mjs',
  'scripts/lib/upgrade-lib.mjs',
  'apps/web/wrangler.toml',
  'apps/web/wrangler.staging.toml',
  'apps/web/.dev.vars.example',
  'apps/web/src/ui/hooks/useAppInfo.ts',
  'apps/web/src/ui/lib/login-panel.ts',
  'apps/web/src/ui/lib/dev-accounts.ts',
  'apps/web/src/ui/components/shared/LogoMark.tsx',
  'apps/web/src/ui/components/LoginArt.tsx',
  'apps/web/src/ui/index.css',
  'apps/web/src/shared/theme-tokens.css',
  'apps/web/src/ui/index.html',
  'apps/web/src/ui/public/assets/theme-init.js',
  'apps/cli/src/config.ts',
  'apps/cli/package.json',
  'apps/web/src/api/utils/core/hash.ts',
  'apps/web/src/api/utils/core/mailbox.ts',
  '.claude/settings.json',
  'apps/web/src/app.ts',
  'apps/web/src/app-schema.ts',
  '.github/workflows/ci.yml',
  '.github/workflows/evals.yml',
]
/** This branch's 1.0 files that take them over. */
const NEXT_PATHS = [
  'apps/web/wrangler.toml',
  'apps/web/wrangler.staging.toml',
  'apps/web/.dev.vars.example',
  'apps/web/src/brand.ts',
  'apps/web/src/ui/brand/index.ts',
  'apps/web/src/ui/brand/BrandMark.tsx',
  'apps/web/src/ui/brand/LoginArt.tsx',
  'apps/web/src/ui/index.css',
  'apps/web/src/ui/theme.css',
  'apps/web/src/shared/theme-tokens.css',
  'apps/web/src/ui/index.html',
  'apps/web/src/ui/public/assets/theme-init.js',
  'apps/cli/src/cli.ts',
  'apps/cli/package.json',
  '.claude/settings.json',
  'apps/web/src/app.ts',
  'apps/web/src/app-schema.ts',
  '.github/workflows/ci.yml',
  '.github/workflows/evals.yml',
]
/** 0.x files 1.0 no longer has in the scaffold. */
const GONE = [
  'scripts/lib/rename-lib.mjs',
  'scripts/lib/brand.mjs',
  'scripts/lib/contrast.mjs',
  'scripts/lib/upgrade-lib.mjs',
  'apps/web/src/ui/hooks/useAppInfo.ts',
  'apps/web/src/ui/lib/login-panel.ts',
  'apps/web/src/ui/lib/dev-accounts.ts',
  'apps/web/src/ui/components/shared/LogoMark.tsx',
  'apps/web/src/ui/components/LoginArt.tsx',
  'apps/cli/src/config.ts',
  'apps/web/src/api/utils/core/hash.ts',
  'apps/web/src/api/utils/core/mailbox.ts',
]
const KIT_ONLY = ['scripts/changelog-nudge.mjs', 'scripts/release-site-nudge.mjs']

/** The kit with 0.51.0 and 1.0.0 carrying the real files above. */
export function carryKit(): Kit {
  const MAILBOX = '0.51.4:apps/web/src/api/utils/core/mailbox.ts'
  const blobs = showAll([
    ...OLD_PATHS.map(rel => `0.51.4:${rel}`),
    ...NEXT_PATHS.map(rel => `HEAD:${rel}`),
    MAILBOX,
  ])
  const show = (spec: string) => blobs.get(spec) as Buffer
  const old: Record<string, string | Buffer | null> = {}
  for (const rel of OLD_PATHS) old[rel] = show(`0.51.4:${rel}`)
  old['apps/web/migrations/meta/_journal.json'] =
    `${JSON.stringify({ version: '7', dialect: 'postgresql', entries: [{ idx: 0, version: '7', when: 1, tag: '0000_init', breakpoints: true }] }, null, 2)}\n`
  const next: Record<string, string | Buffer | null> = {}
  for (const rel of GONE) next[rel] = null
  for (const rel of NEXT_PATHS) next[rel] = show(`HEAD:${rel}`)
  next['packages/kit-core/package.json'] =
    '{ "name": "@rocketflare/kit-core", "version": "1.0.0" }\n'
  next['packages/kit-core/src/email/mailbox.ts'] = show(MAILBOX)
  return replantKit({ old, next, kitOnly: KIT_ONLY })
}

/**
 * A 0.x copy of `kit` at 0.51.0, renamed with the pin's own rename library (its every step, as the
 * inventory's translator reproduces it), committed on `main`.
 */
export async function pinRenamedCopy(
  kit: Kit,
  app = { slug: 'acme-desk', display: 'Acme Desk', domain: 'acme-desk.example' }
): Promise<Copy> {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rf-rpcarry-'))
  gitIn(root, 'init', '-q')
  const commit = gitIn(kit.dir, 'rev-parse', '0.51.0^{commit}').trim()
  const archive = execFileSync('git', ['archive', '--format=tar', commit], {
    cwd: kit.dir,
    maxBuffer: 1 << 28,
  })
  execFileSync('tar', ['-x', '-f', '-'], { cwd: root, input: archive })
  const lib = await loadPinRename(kit.dir, commit)
  try {
    const manifest = JSON.parse(readFileSync(path.join(root, '.rocketflare.json'), 'utf8'))
    const kitOnly: string[] = lib.upgrade.kitOnlyGlobs(manifest)
    const names = lib.rename.deriveNames(app.slug, app.display, { domain: app.domain })
    const translate = pinTranslator(lib, names, { kitOnly, kitVersion: '0.51.0' })
    for (const rel of gitIn(kit.dir, 'ls-tree', '-r', '--name-only', commit)
      .split('\n')
      .filter(Boolean)) {
      const abs = path.join(root, rel)
      if (lib.upgrade.matchesAny(rel, kitOnly)) {
        rmSync(abs, { force: true })
        continue
      }
      if (rel === '.rocketflare.json') continue
      const bytes = readFileSync(abs)
      if (lib.rename.isBinary(bytes)) continue
      writeFileSync(abs, translate(rel, bytes.toString('utf8')))
    }
    manifest.app = { slug: names.slug, display: names.display, domain: names.domain }
    manifest.kit.commit = commit
    delete manifest.retiredSurfaces
    writeFileSync(path.join(root, '.rocketflare.json'), formatJson(manifest))
  } finally {
    lib.cleanup()
  }
  const copy = copyAt(root)
  copy.commit('born')
  return copy
}

/** `text` with `from` replaced by `to`, failing loudly when `from` is not there. */
export function edit(text: string, from: string | RegExp, to: string): string {
  const out = text.replace(from, to)
  if (out === text) throw new Error(`fixture edit: ${String(from)} not found`)
  return out
}

/** The app's own work on the copy, as an app makes it: one commit. */
export function appEdits(copy: Copy) {
  const r = (rel: string) => readFileSync(path.join(copy.root, rel), 'utf8')
  const w = (rel: string, text: string | null) => copy.write(rel, text)
  const ui = 'apps/web/src/ui'
  w(
    `${ui}/hooks/useAppInfo.ts`,
    edit(r(`${ui}/hooks/useAppInfo.ts`), "APP_NAME = 'Acme Desk'", "APP_NAME = 'Acme Helpdesk'")
  )
  w(
    `${ui}/lib/login-panel.ts`,
    edit(
      edit(r(`${ui}/lib/login-panel.ts`), /\n {2}art: 'rocket',/, "\n  art: 'type',"),
      /tagline: "[^"]*"/,
      "tagline: 'Support, sorted.'"
    )
  )
  w(
    `${ui}/lib/dev-accounts.ts`,
    edit(
      edit(r(`${ui}/lib/dev-accounts.ts`), /admin@acme-desk\.example/, 'admin@acme.test'),
      "{ email: 'member@example.test', name: 'Mia Member', role: 'member' },",
      "{ email: 'member@example.test', name: 'Mia Member', role: 'member' },\n  { email: 'agent@example.test', name: 'Ada Agent', role: 'member' },"
    )
  )
  w(
    `${ui}/components/shared/LogoMark.tsx`,
    edit(
      r(`${ui}/components/shared/LogoMark.tsx`),
      /function BundledMark\(\{ className \}: \{ className: string \}\) \{[\s\S]*\n\}\n$/,
      'function BundledMark({ className }: { className: string }) {\n  return (\n    <svg viewBox="0 0 10 10" className={className} aria-hidden="true">\n      <circle cx="5" cy="5" r="4" fill="var(--logo-body)" />\n    </svg>\n  )\n}\n'
    )
  )
  w(
    'apps/web/src/shared/theme-tokens.css',
    edit(
      r('apps/web/src/shared/theme-tokens.css'),
      /--color-primary: [^;]+;/,
      '--color-primary: oklch(0.55 0.2 250);'
    )
  )
  w(
    `${ui}/index.css`,
    `${edit(
      edit(
        r(`${ui}/index.css`),
        /(\[data-theme="acme-desk-light"\] \{\n {2}--surface-app: )[^;]+;/,
        '$1oklch(0.3 0.05 250);'
      ),
      /(\.login-art \.login-art-flare \{[^}]*?)\}/,
      '$1  opacity: 0.6;\n}'
    )}\n.acme-banner {\n  color: var(--rail);\n}\n`
  )
  w(
    `${ui}/index.html`,
    edit(r(`${ui}/index.html`), '<head>', '<head>\n    <meta name="acme" content="1" />')
  )
  w(
    'apps/cli/src/config.ts',
    edit(
      edit(r('apps/cli/src/config.ts'), "ENV_PREFIX = 'ACME_DESK'", "ENV_PREFIX = 'ACME'"),
      "CONFIG_DIR_NAME = '.acme-desk'",
      "CONFIG_DIR_NAME = '.acme'"
    )
  )
  w(
    'apps/cli/package.json',
    edit(r('apps/cli/package.json'), '"acme-desk": "./dist/cli.js"', '"acme": "./dist/cli.js"')
  )
  for (const [file, suffix] of [
    ['apps/web/wrangler.toml', ''],
    ['apps/web/wrangler.staging.toml', '-staging'],
  ] as const) {
    let t = edit(
      r(file),
      /LOG_LEVEL = "info"\n/,
      'LOG_LEVEL = "info"\nACME_REGION = "eu"                  # where the app keeps its archive\n'
    )
    t = edit(t, /EMAIL_FROM = "[^"]*"/, 'EMAIL_FROM = "Acme Helpdesk <help@acme.test>"')
    w(
      file,
      `${t}\n# The app's archive bucket.\n[[r2_buckets]]\nbinding = "ARCHIVE"\nbucket_name = "acme-archive${suffix}"\n`
    )
  }
  w(
    'apps/web/.dev.vars.example',
    `${r('apps/web/.dev.vars.example')}# Where the app keeps its archive.\nACME_REGION=eu\n`
  )
  const settings = JSON.parse(r('.claude/settings.json'))
  settings.hooks.PostToolUse.push({
    matcher: 'Write',
    hooks: [
      { type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/scripts/acme-lint.mjs"', timeout: 10 },
    ],
  })
  settings.permissions = { allow: ['Bash(pnpm acme:*)'] }
  w('.claude/settings.json', formatJson(settings))
  w('scripts/acme-lint.mjs', "console.log('acme lint')\n")
  const prov = JSON.parse(r('.rocketflare.json'))
  prov.localEdits = [
    {
      path: 'apps/web/src/api/utils/core/mailbox.ts',
      kind: 'fix',
      reason: 'retry the send once when the provider times out',
      seamConsidered: 'none fits',
      date: '2026-11-01',
    },
  ]
  w('.rocketflare.json', formatJson(prov))
  // An own domain, registered in the assembly files, with one table and its migration.
  w(
    'apps/web/src/acme-orders/index.ts',
    "export const acmeOrders = { id: 'acme-orders' } as const\n"
  )
  w('apps/web/src/acme-orders/db/schema.ts', "export const acmeOrdersTable = 'acme_orders'\n")
  w(
    'apps/web/src/app.ts',
    edit(
      edit(
        r('apps/web/src/app.ts'),
        "import { exampleHr } from './example-hr'",
        "import { acmeOrders } from './acme-orders'\nimport { exampleHr } from './example-hr'"
      ),
      '[exampleHr, exampleSales]',
      '[exampleHr, exampleSales, acmeOrders]'
    )
  )
  w(
    'apps/web/src/app-schema.ts',
    `${r('apps/web/src/app-schema.ts')}export * from './acme-orders/db/schema'\n`
  )
  w(
    'apps/web/migrations/0001_orders.sql',
    'CREATE TABLE acme_orders (id int);\nCREATE POLICY p ON acme_orders TO "acme_desk_app" USING (true);\n'
  )
  const journal = JSON.parse(r('apps/web/migrations/meta/_journal.json'))
  journal.entries.push({ idx: 1, version: '7', when: 2, tag: '0001_orders', breakpoints: true })
  w('apps/web/migrations/meta/_journal.json', `${JSON.stringify(journal, null, 2)}\n`)
  w(
    '.github/workflows/ci.yml',
    edit(r('.github/workflows/ci.yml'), /\n$/, '\n# the app runs its own lint in CI too\n')
  )
  w(
    '.github/workflows/evals.yml',
    edit(r('.github/workflows/evals.yml'), /\n$/, '\n# evals run weekly for the app\n')
  )
  w(
    '.github/workflows/nightly.yml',
    'on: { schedule: [{ cron: "0 3 * * *" }] }\njobs: { lint: { runs-on: ubuntu-latest, steps: [{ run: node scripts/acme-lint.mjs }] } }\n'
  )
  // Three releases of its own: the root version moved on, the changelog has a section each.
  w('package.json', edit(r('package.json'), '"version": "0.1.0"', '"version": "0.1.2"'))
  w('CHANGELOG.md', APP_CHANGELOG_TEXT)
  copy.commit('the app’s own work')
}

/** The changelog of the app's own three releases. */
export const APP_CHANGELOG_TEXT =
  '# Changelog\n\n## Unreleased\n\n## 0.1.2\n\nThe archive.\n\n## 0.1.1\n\nOrders.\n\n## 0.1.0\n\nFirst.\n'

/** One test file's kit and edited copy template, and the folders made from them. */
export async function carryWorld() {
  const kit = carryKit()
  const template = await pinRenamedCopy(kit)
  template.write('apps/web/src/gadget/index.ts', null)
  template.commit('remove the gadget example')
  appEdits(template)
  const made: string[] = []
  return {
    kit,
    template,
    freshCopy() {
      const copy = cloneCopy(template)
      const wt = `${copy.root}-replant`
      made.push(copy.root, wt)
      return { copy, wt }
    },
    /** `plant <copy> --apply --install` into `wt` (a fake pnpm on PATH); two may run at once. */
    planted(copy: Copy, wt: string, pnpmBin: string) {
      return replantAsync(
        ['plant', copy.root, '--kit', kit.dir, '--worktree', wt, '--apply', '--install'],
        {
          PATH: `${pnpmBin}${path.delimiter}${process.env.PATH}`,
        }
      )
    },
    cleanup() {
      kit.cleanup()
      template.cleanup()
      for (const dir of made) rmSync(dir, { recursive: true, force: true })
    },
  }
}
