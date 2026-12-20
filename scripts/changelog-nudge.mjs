#!/usr/bin/env node
/**
 * A Claude Code `PreToolUse` hook: before a `git commit`, notice when a behaviour change is about
 * to be committed without a porting note: a fragment `docs/upgrades/unreleased/<slug>.md` (the
 * documented way) or an entry in the legacy `docs/upgrades/unreleased.md`.
 *
 * Why bother, given `.github/workflows/kit.yml` checks the same thing: the entry is much easier to
 * write while the change is in your head than a day later from a diff, and the note is the ONLY
 * thing that carries a kit improvement into the copies people are running.
 *
 * Two honest limits. It only fires inside a Claude Code session — a commit typed in a terminal
 * never sees it — and it is advisory: it prints and exits 0. The gate is CI; the hard stop is the
 * tag (`packages/kit-tools/bin/release-check.mjs`). Change the final `exit 0` to `exit 2` to make it blocking.
 *
 * It exits silently in an app rather than the kit: `.rocketflare.json` with an `app` block means
 * somebody's product, and the kit's release discipline is none of its business. It DOES fire in a
 * plugin repository (D31) — a checkout with a plugin's manifest at its root: `plugin.json` beside a
 * `package.json`, or a 0.x `rocketflare-plugin.json` — because a
 * plugin has the same problem for the same reason: a host absorbs a plugin release by reading its
 * notes, so a release with none is a gap every host has to step over.
 *
 * Reads the hook payload as JSON on stdin. Never fails a commit on its own error.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLUGIN_MANIFEST_FILE } from '../packages/kit-tools/src/plugins/internal/plugin-lib.mjs'
import { MANIFEST_FILE } from '../packages/kit-tools/src/repository/internal/manifest.mjs'
import {
  behaviourFiles,
  recordsPortingNote,
} from '../packages/kit-tools/src/upgrade/internal/upgrade-lib.mjs'
import { hookJson } from './lib/nudge-lib.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NOTE = 'docs/upgrades/unreleased.md'
const FRAGMENT = 'docs/upgrades/unreleased/<slug>.md'

const readStdin = () => {
  try {
    return readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

function main() {
  const payload = (() => {
    try {
      return JSON.parse(readStdin())
    } catch {
      return {}
    }
  })()
  const command = payload?.tool_input?.command ?? ''
  if (payload.tool_name !== 'Bash' || !/\bgit\s+commit\b/.test(command)) return

  const manifestPath = path.join(REPO_ROOT, MANIFEST_FILE)
  const has = file => existsSync(path.join(REPO_ROOT, file))
  const isPluginRepo = has(PLUGIN_MANIFEST_FILE) || (has('plugin.json') && has('package.json'))
  if (!existsSync(manifestPath) && !isPluginRepo) return
  if (existsSync(manifestPath) && JSON.parse(readFileSync(manifestPath, 'utf8')).app != null) return
  if (!existsSync(path.join(REPO_ROOT, NOTE))) return

  const staged = execFileSync('git', ['diff', '--cached', '--name-only'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter(Boolean)

  // `git commit -a` stages tracked changes as it runs, so look at those too.
  const all = /\bcommit\b[^|;]*\s-[a-zA-Z]*a/.test(command)
    ? [
        ...staged,
        ...execFileSync('git', ['diff', '--name-only'], { cwd: REPO_ROOT, encoding: 'utf8' })
          .trim()
          .split('\n')
          .filter(Boolean),
      ]
    : staged

  if (recordsPortingNote(all)) return
  // The same predicate `packages/kit-tools/bin/release-check.mjs --unreleased` applies in CI: this hook exists to
  // catch the note BEFORE the gate does, which it can only do by agreeing with it exactly.
  const behaviour = behaviourFiles(all)
  if (behaviour.length === 0) return

  // JSON, not plain text: a PreToolUse hook's plain stdout goes to the debug log and never reaches
  // Claude, which is how this nudge was silent until it was rewritten (`lib/nudge-lib.mjs`).
  process.stdout.write(
    hookJson(
      `This commit changes ${behaviour.length} file(s) under apps/ or packages/ with no porting note.\n` +
        `Every ${isPluginRepo ? 'host that installed this plugin' : 'copy of the kit'} absorbs this change by reading that note; without one the change is\n` +
        `invisible to all of them. Add a fragment, ${FRAGMENT} (docs/upgrades/README.md has the\n` +
        'shape), or say why this one needs none.\n' +
        `First few: ${behaviour.slice(0, 5).join(', ')}`,
      `No porting note (${FRAGMENT}) for ${behaviour.length} changed source file(s).`
    )
  )
}

try {
  main()
} catch {
  // A hook must never be the reason a commit fails.
}
process.exit(0)
