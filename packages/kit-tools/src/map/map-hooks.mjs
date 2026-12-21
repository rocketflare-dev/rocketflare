/**
 * What the build map's Claude Code hooks decide (`packages/kit-tools/bin/map-hook.mjs`). Light on purpose: the hooks run on every turn, so this imports
 * only `./map-state.mjs`; the Stop hook loads the full check only for an unattended build.
 *
 * - SessionStart: one line while a build is open
 * - PostToolUse on Bash: `pnpm map start` or `pnpm map next` makes this session the owner
 * - Stop: nothing for no build or another session's; for the owner, a one-line status when the
 *   build is interactive, and a block with the unmet criteria when it is unattended
 * Tests: `packages/kit-tools/tests/config/map-hook.test.ts`.
 */
import { statusLine, updateState } from './map-state.mjs'

/** Whether a Bash command ran `pnpm map start` or `pnpm map next`. */
export function takesOwnership(command) {
  return /(?:^|[\s;&|(])pnpm(?:\s+-{1,2}[\w-]+)*\s+(?:run\s+)?map\s+(?:start|next)\b/.test(
    String(command ?? '')
  )
}

/** Records the owning session. */
export function setOwner(root, sessionId) {
  updateState(root, state => (state.owner === sessionId ? null : { ...state, owner: sessionId }))
}

/**
 * The Stop hook's answer: `{ exit, stdout?, stderr? }`.
 * @param {any} state the open build
 * @param {{ session_id?: string }} payload
 * @param {() => string[]} unmet the check's lines (run only for an unattended owner)
 */
export function stopDecision(state, payload, unmet) {
  if (!state || !payload.session_id || state.owner !== payload.session_id) return { exit: 0 }
  if (!state.unattended) {
    return {
      exit: 0,
      stdout: JSON.stringify({ systemMessage: `${statusLine(state)} pnpm map next goes on.` }),
    }
  }
  const lines = unmet()
  if (!lines.length) return { exit: 0 }
  return {
    exit: 2,
    stderr: [
      'The build is not finished:',
      ...lines.map(l => `- ${l}`),
      'Run pnpm map next and do what it says. If it cannot be finished: pnpm map stop "<reason>".',
    ].join('\n'),
  }
}
