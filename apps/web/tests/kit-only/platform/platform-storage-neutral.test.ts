/**
 * The neutral side of storage names no R2.
 * Moved from `packages/kit-platform-cloudflare/tests/config/platform-storage.test.ts` (kit 1.6): it reads files across the kit's packages and the checkout's
 * routes, a claim about the kit's tree rather than the package over the fixture app.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileOf } from '@rocketflare/kit-tools/repository/kit-files'
import { describe, expect, it } from 'vitest'

const REPO = path.resolve(__dirname, '../../../../..')

describe('the neutral side names no R2', () => {
  // These hold the upload policy and its callers; only `src/platform/cloudflare/` may know it is
  // R2. The upload service's nightly prune reaches its buckets through the cron's platform too.
  const NEUTRAL = [
    'kit-core/platform/types',
    'kit-core/files/internal/storage',
    'kit-core/files/uploads',
    'kit-core/files/upload-targets',
    'apps/web/src/api/routes/files.ts',
    'apps/web/src/api/routes/ai-documents.ts',
    'apps/web/src/api/routes/uploads.ts',
    'kit-core/org/tenant-purge',
    'kit-ai/knowledge/documents/document-convert',
  ]
  /** A kit key's or an app path's text (`packages/kit-tools/src/repository/kit-files.mjs`), wherever the file is. */
  const source = (file: string) => readFileSync(path.join(REPO, fileOf(file)), 'utf8')

  it.each(NEUTRAL)('%s', file => {
    const text = source(file)
    expect(text).not.toMatch(/\bR2(Bucket|Object|Objects|ObjectBody|Conditional)\b/)
    expect(text).not.toMatch(/\.FILES\b/)
    expect(text).not.toMatch(/\bcreateR2Storage\b|\bpresignUrl\b|\bonlyIf\b/)
    expect(text).not.toMatch(/from '[^']*(platform\/cloudflare|kit-platform-cloudflare)(\/|')/)
    // No binding read by name and no runtime env type: a store comes from the platform.
    expect(text).not.toMatch(/\bCloudflare\.Env\b|\benv\[/)
  })

  it('the R2 implementation loads outside the Workers runtime', () => {
    // `pnpm seed` and the plugin API reach `cloudflarePlatform` under Node.
    for (const file of [
      'kit-platform-cloudflare/storage',
      'kit-platform-cloudflare/internal/sigv4',
    ]) {
      expect(source(file)).not.toMatch(/from 'cloudflare:workers'/)
    }
  })
})
