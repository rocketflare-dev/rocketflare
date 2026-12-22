/**
 * The rename, dry: the real files that carry a runtime name, translated in memory exactly as
 * `packages/kit-tools/bin/rename.mjs my-app "My App" --domain example.com` would write them (the token pass, then
 * `applyBrand` for `src/brand.ts`), and which names MOVED to the app's and which STAYED the kit's.
 *
 * The app's names move: its slug (and with it, at run time, the jobs queue and the API-key prefix),
 * the toml queue names, the CLI's command, env prefix, config directory and key prefix. The
 * names a sealed package holds stay the kit's (the rename never touches `packages/kit-*`): its
 * name, the span attributes and Symbols, the signed-state label, the eval targets, the tooling
 * switches, the themes, the RLS role, the test-database stamp and the demo seed's salt. Kit-only:
 * it drives the kit's rename.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'
import {
  applyBrand,
  applyReplacements,
  BRAND_TS,
  CLI_TS,
  cliNameMismatches,
  deriveNames,
  SEALED_PACKAGE_PATH,
} from '../../../../packages/kit-tools/src/setup/internal/rename-lib.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const names = deriveNames('my-app', 'My App', { domain: 'example.com' })
/** A file's text: a kit file by package and subpath, anything else by its repo path. */
const read = (rel: string) => readFileSync(path.join(REPO_ROOT, fileOf(rel)), 'utf8')
/** The file as a renamed copy would hold it: a sealed package's bytes are never translated. */
const renamed = (rel: string) =>
  rel === BRAND_TS
    ? applyBrand(read(rel), {
        slug: names.slug,
        name: names.display,
        devAccountDomain: names.domain,
      }).source
    : SEALED_PACKAGE_PATH.test(fileOf(rel))
      ? read(rel)
      : applyReplacements(read(rel), names).text

describe('a renamed copy: the app’s names move', () => {
  it('the slug the server derives the queue and the key prefix from', () => {
    const brand = renamed(BRAND_TS)
    expect(brand).toContain("slug: 'my-app',")
    expect(brand).toContain("name: 'My App',")
    // Nothing else holds them: the queue and the key prefix are derived at run time, so the
    // sealed files that derive them are the same bytes in every app.
    for (const file of ['kit-core/jobs/internal/producer', 'kit-core/crypto/internal/hash']) {
      expect(renamed(file), file).toBe(read(file))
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
})

describe('a renamed copy: a sealed package keeps every name, even those a 0.x copy translated', () => {
  it('the RLS role, which the app’s migrations and test environment name too', () => {
    expect(renamed('kit-core/db/internal/rls')).toContain("APP_ROLE = 'rocketflare_app'")
    expect(renamed('apps/web/.env.test')).toContain('rocketflare_app')
    expect(renamed('apps/web/.env.test')).not.toContain('my_app_app')
  })

  it('the test-database stamp and the demo seed’s salt', () => {
    expect(renamed('packages/kit-tools/src/gate/test-db.mjs')).toContain(
      "COMMENT_PREFIX = 'rocketflare-test-checkout:'"
    )
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
    expect(renamed('packages/kit-tools/src/seed/seed.ts')).toContain('`rocketflare-demo:${key}`')
  })
})

describe('a renamed copy: the kit’s names stay', () => {
  it('its name, the OTLP scope and the reserved plugin-id word', () => {
    expect(renamed('kit-contracts/registry/internal/name')).toContain("KIT_NAME = 'rocketflare'")
  })

  it('the span attributes and the process-wide Symbols', () => {
    const attrs = renamed('kit-core/observability/internal/genai-attributes')
    expect(attrs).toContain("tenantId: 'rocketflare.tenant_id'")
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
    expect(attrs).toContain('attrs[`rocketflare.${key}`]')
    expect(renamed('kit-agents/evals/traces')).toContain("attributes->>'rocketflare.name'")
    expect(renamed('kit-core/org/internal/domain-switch')).toContain(
      "Symbol.for('rocketflare.publicUnit')"
    )
    expect(renamed('packages/kit-testkit/src/setup/network-guard.ts')).toContain(
      "Symbol.for('rocketflare.tests.networkGuard')"
    )
  })

  it('the signed-state label, the eval targets, the tooling switches and the themes', () => {
    expect(renamed('kit-core/identity/providers/internal/signed-state')).toContain(
      "STATE_KEY_INFO = 'rocketflare:signed-state:v1'"
    )
    expect(renamed('kit-evals/judge-harness')).toContain("name: 'rocketflare-judge'")
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
    expect(renamed('kit-evals/agent-target')).toContain('`rocketflare-agent:${agentKey}`')
    expect(renamed('kit-evals/skill-target')).toContain('a copy of the Rocketflare kit')
    expect(renamed('packages/kit-tools/bin/guard.mjs')).toContain('ROCKETFLARE_GUARD=0')
    for (const file of ['kit-ui/kit-ui', 'apps/web/src/ui/themes.ts'])
      for (const name of ['rocketflare-light', 'rocketflare-dark'])
        expect(renamed(file), file).toContain(`name: '${name}'`)
  })
})
