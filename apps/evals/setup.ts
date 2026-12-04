/**
 * Per-file setup: hand the app to the test kit (`apps/web/tests/test-app.ts`) and load it before the
 * file's hooks, then end every pooled handle so connection counts do not climb file after file.
 */
import '../web/tests/test-app'
import { closeAllDatabases } from '@rocketflare/kit-core/db/client'
import { afterAll, beforeAll } from 'vitest'
import { loadTestApp } from '@rocketflare/kit-testkit/fixtures/test-app'

beforeAll(async () => {
  await loadTestApp()
})

afterAll(async () => {
  await closeAllDatabases()
})
