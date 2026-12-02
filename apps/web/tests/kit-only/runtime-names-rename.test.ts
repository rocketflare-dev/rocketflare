/**
 * The rename, dry: the real files that carry a runtime name, translated in memory exactly as
 * `scripts/rename.mjs my-app "My App" --domain example.com` would write them (the token pass, then
 * `applyBrand` for `src/brand.ts`), and which names MOVED to the app's and which STAYED the kit's.
 *
 * The app's names move: its slug (and with it, at run time, the jobs queue and the API-key prefix),
 * the toml queue names, the CLI's command, env prefix, config directory and key prefix, and the
 * names this slice stopped on (the RLS role, the test-database stamp, the demo seed's salt). The
 * kit's names stay: its name, the span attributes and Symbols, the signed-state label, the eval
 * targets, the tooling switches and the themes. Kit-only: it drives the kit's rename.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  applyBrand,
  applyReplacements,
  BRAND_TS,
  CLI_TS,
  cliNameMismatches,
  deriveNames,
} from '../../../../scripts/lib/rename-lib.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const names = deriveNames('my-app', 'My App', { domain: 'example.com' })
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, rel), 'utf8')
/** The file as a renamed copy would hold it. */
const renamed = (rel: string) =>
  rel === BRAND_TS
    ? applyBrand(read(rel), {
        slug: names.slug,
        name: names.display,
        devAccountDomain: names.domain,
      }).source
    : applyReplacements(read(rel), names).text

describe('a renamed copy: the app’s names move', () => {
  it('the slug the server derives the queue and the key prefix from', () => {
    const brand = renamed(BRAND_TS)
    expect(brand).toContain("slug: 'my-app',")
    expect(brand).toContain("name: 'My App',")
    // Nothing else holds them: the queue and the key prefix are derived at run time, so the
    // rename changes nothing in either file but the workspace scope, which Phase B settles.
    for (const file of [
      'apps/web/src/api/services/jobs.ts',
      'apps/web/src/api/utils/core/hash.ts',
    ]) {
      expect(renamed(file), file).toBe(read(file).replaceAll('@rocketflare/', '@my-app/'))
    }
  })

  it('the queue names in both tomls, which `<slug>-jobs` must match', () => {
    expect(renamed('apps/web/wrangler.toml')).toMatch(/^queue = "my-app-jobs"$/m)
    expect(renamed('apps/web/wrangler.staging.toml')).toMatch(/^queue = "my-app-jobs-staging"$/m)
    expect(renamed('apps/web/wrangler.toml')).not.toMatch(/rocketflare-jobs/)
  })

  it('the CLI’s command, env prefix, config directory and key prefix', () => {
    expect(cliNameMismatches(renamed(CLI_TS), names)).toEqual([])
    expect(JSON.parse(renamed('apps/cli/package.json')).bin).toEqual({ 'my-app': './dist/cli.js' })
  })

  it('the names stopped on, which a copy holds data under', () => {
    expect(renamed('apps/web/src/db/schema/rls.ts')).toContain("APP_ROLE = 'my_app_app'")
    expect(renamed('scripts/lib/test-db.mjs')).toContain("COMMENT_PREFIX = 'my-app-test-checkout:'")
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
    expect(renamed('apps/web/scripts/lib/seed.ts')).toContain('`my-app-demo:${key}`')
  })
})

describe('a renamed copy: the kit’s names stay', () => {
  it('its name, the OTLP scope and the reserved plugin-id word', () => {
    expect(renamed('packages/shared/src/kit/name.ts')).toContain("KIT_NAME = 'rocketflare'")
  })

  it('the span attributes and the process-wide Symbols', () => {
    const attrs = renamed('apps/web/src/api/observability/genai-attributes.ts')
    expect(attrs).toContain("tenantId: 'rocketflare.tenant_id'")
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
    expect(attrs).toContain('attrs[`rocketflare.${key}`]')
    expect(renamed('apps/web/src/api/services/traces.ts')).toContain(
      "attributes->>'rocketflare.name'"
    )
    expect(renamed('apps/web/src/api/services/domain-switch.ts')).toContain(
      "Symbol.for('rocketflare.publicUnit')"
    )
    expect(renamed('apps/web/tests/helpers/network-guard.ts')).toContain(
      "Symbol.for('rocketflare.tests.networkGuard')"
    )
  })

  it('the signed-state label, the eval targets, the tooling switches and the themes', () => {
    expect(renamed('apps/web/src/plugins/api/secrets.ts')).toContain(
      "STATE_KEY_INFO = 'rocketflare:signed-state:v1'"
    )
    expect(renamed('apps/evals/kit/judge-harness.ts')).toContain("name: 'rocketflare-judge'")
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
    expect(renamed('apps/evals/kit/agent-target.ts')).toContain('`rocketflare-agent:${agentKey}`')
    expect(renamed('apps/evals/kit/skill-target.ts')).toContain('a copy of the Rocketflare kit')
    expect(renamed('scripts/kit-guard.mjs')).toContain('ROCKETFLARE_GUARD=0')
    expect(renamed('apps/web/src/ui/components/ThemeToggle.tsx')).toContain(
      "THEMES = ['rocketflare-light', 'rocketflare-dark']"
    )
  })
})
