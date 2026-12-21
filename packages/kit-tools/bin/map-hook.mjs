#!/usr/bin/env node
/**
 * The build map's Claude Code hook (`.claude/settings.json`), one entry for three events. Every
 * decision is in `src/map/map-hooks.mjs`.
 *
 * - `SessionStart`: one line while a build is open: its destination, phase and age, and how to
 *   resume or close it
 * - `PostToolUse` on Bash: a `pnpm map start` or `pnpm map next` makes this session the owner
 * - `Stop`: for the owner only. An interactive build gets a one-line status (`systemMessage`); an
 *   unattended one is checked, and an unmet check holds the turn (exit 2, the lines on stderr)
 *
 * Exits at once when no build is open: it runs on every turn. Fails open: any other error is
 * silence and exit 0.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

if (!existsSync(path.join(ROOT, '.rocketflare/build/state.json'))) process.exit(0)

try {
  const payload = JSON.parse(readFileSync(0, 'utf8') || '{}')
  const { openBuildLine, readState } = await import('../src/map/map-state.mjs')
  const { setOwner, stopDecision, takesOwnership } = await import('../src/map/map-hooks.mjs')
  const state = readState(ROOT)
  if (!state) process.exit(0)
  const event = payload.hook_event_name
  if (event === 'SessionStart') {
    console.log(openBuildLine(state))
  } else if (event === 'PostToolUse') {
    if (
      payload.tool_name === 'Bash' &&
      payload.session_id &&
      takesOwnership(payload.tool_input?.command)
    ) {
      setOwner(ROOT, payload.session_id)
    }
  } else if (event === 'Stop') {
    const { check } = state.unattended ? await import('../src/map/map-lib.mjs') : { check: null }
    const decision = stopDecision(state, payload, () => check?.(ROOT).lines ?? [])
    if (decision.stdout) console.log(decision.stdout)
    if (decision.stderr) console.error(decision.stderr)
    process.exit(decision.exit)
  }
} catch {
  process.exit(0)
}
