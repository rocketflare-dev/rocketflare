/**
 * The local Workers AI switch, kept OUT of every tracked file. Workers AI has no local emulation:
 * the dev Worker (workerd inside Vite, `@cloudflare/vite-plugin`) proxies the `[ai]` binding to
 * Cloudflare as a remote binding, which needs `wrangler login`. A machine that wants to run
 * without one sets `DEV_WORKERS_AI=off` — in the shell or in `apps/web/.dev.vars` (git-ignored; the
 * shell wins, as for `DEV_PORT`) — and the dev Worker then starts with no `AI` binding at all and
 * no remote-bindings session: the plugin's config customizer drops `[ai]`
 * (`packages/kit-tools/src/setup/dev-worker.mjs`).
 *
 * Why no binding rather than a stub: a stub that throws when called makes
 * `models/internal/resolve.ts` see a binding and answer 500 instead of falling through to keys and
 * tenant providers (and 503). The two tracked tomls and the generated `worker-configuration.d.ts`
 * stay identical online or offline. `pnpm bootstrap --offline` / `--online` write and clear the
 * key. Types: `dev-ai.d.mts`.
 */
import { aiBlockState } from './bootstrap-lib.mjs'

export const DEV_WORKERS_AI = 'DEV_WORKERS_AI'

const OFF = new Set(['off', 'false', '0', 'no'])

/**
 * Pure: `'off'` when `DEV_WORKERS_AI` (shell first, then `.dev.vars`) says off, else `'on'`. A
 * blank value counts as unset, so `DEV_WORKERS_AI=` in `.dev.vars` is "on".
 */
export function devWorkersAiMode(env = {}, devVars = {}) {
  for (const source of [env, devVars]) {
    const value = source?.[DEV_WORKERS_AI]
    if (value !== undefined && String(value).trim() !== '') {
      return OFF.has(String(value).trim().toLowerCase()) ? 'off' : 'on'
    }
  }
  return 'on'
}

/**
 * Pure: the line `pnpm dev` prints about Workers AI for a mode and the tracked `wrangler.toml`
 * text, or null. A copy from before the switch moved may still have `[ai]` commented out in git.
 */
export function devAiNote(mode, tomlText) {
  if (aiBlockState(tomlText) === 'off') {
    return '[ai] is commented out in wrangler.toml itself — run `pnpm bootstrap --offline` (or --online) to restore the tomls and keep the switch in .dev.vars'
  }
  return mode === 'off'
    ? `Workers AI off (${DEV_WORKERS_AI}=off): the dev Worker has no AI binding`
    : null
}
