/**
 * The platform conformance suites over the app's own platform, a kit check collected only where
 * `src/kit.ts` builds a platform other than the kit's Cloudflare one (kit-tools' `platformOf`):
 * every suite runs over the implementations the app hands in (`tests/test-app.ts`, `platform`),
 * and a suite it says nothing of fails, naming it (`../../src/conformance/platform-app.ts`).
 */
import path from 'node:path'
import { platformOf } from '@rocketflare/kit-tools/gate/test-tiers'
import { describeAppPlatform } from '../../src/conformance/platform-app'
import { loadTestApp } from '../../src/fixtures/test-app'

const app = await loadTestApp()
describeAppPlatform(
  platformOf(path.resolve(import.meta.dirname, '../../../..')) ?? 'its platform',
  (await app.platform?.()) ?? null
)
