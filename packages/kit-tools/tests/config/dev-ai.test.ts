/**
 * `packages/kit-tools/src/setup/dev-ai.mjs` — the local Workers AI switch, kept out of every tracked file.
 * `DEV_WORKERS_AI=off` (shell, then `.dev.vars`) starts the dev Worker without `[ai]` (the Vite
 * plugin's config customizer, `dev-worker.mjs`); the tomls themselves (and so
 * `worker-configuration.d.ts`) are never edited for it.
 */
import { describe, expect, it } from 'vitest'
import { devAiNote, devWorkersAiMode } from '../../src/setup/dev-ai.mjs'

const TOML = [
  'name = "app"',
  'main = "src/worker.ts"',
  '',
  '# Workers AI.',
  '[ai]',
  'binding = "AI"',
  'remote = true',
  '',
  '[[workflows]]',
  'binding = "AGENT_RUN_WORKFLOW"',
  '',
].join('\n')

describe('devWorkersAiMode', () => {
  it('is on unless DEV_WORKERS_AI says off', () => {
    expect(devWorkersAiMode()).toBe('on')
    expect(devWorkersAiMode({}, { DEV_WORKERS_AI: 'off' })).toBe('off')
    expect(devWorkersAiMode({}, { DEV_WORKERS_AI: 'false' })).toBe('off')
    expect(devWorkersAiMode({}, { DEV_WORKERS_AI: 'on' })).toBe('on')
  })

  it('lets the shell win over .dev.vars, and treats a blank value as unset', () => {
    expect(devWorkersAiMode({ DEV_WORKERS_AI: 'on' }, { DEV_WORKERS_AI: 'off' })).toBe('on')
    expect(devWorkersAiMode({ DEV_WORKERS_AI: 'off' }, {})).toBe('off')
    expect(devWorkersAiMode({ DEV_WORKERS_AI: ' ' }, { DEV_WORKERS_AI: 'off' })).toBe('off')
    expect(devWorkersAiMode({}, { DEV_WORKERS_AI: '' })).toBe('on')
  })
})

describe('devAiNote', () => {
  it('says nothing online, names the switch offline', () => {
    expect(devAiNote('on', TOML)).toBeNull()
    expect(devAiNote('off', TOML)).toMatch(/DEV_WORKERS_AI=off/)
  })

  it('names the recovery when the tracked toml itself is still commented out', () => {
    const commented = TOML.replace(
      '[ai]\nbinding = "AI"\nremote = true',
      '# [ai]\n# binding = "AI"\n# remote = true'
    )
    expect(devAiNote('on', commented)).toMatch(/pnpm bootstrap --offline/)
  })
})
