/**
 * Per-file setup: hand the app to the test kit (`apps/web/tests/test-app.ts`) and load it before the
 * file's hooks, then end every pooled handle so connection counts do not climb file after file.
 */
import '../web/tests/test-app'
import { afterAll, beforeAll } from 'vitest'
import { closeAllDatabases } from '@rocketflare/kit-core/db/client'
import { loadTestApp } from '../web/tests/helpers/test-app'

beforeAll(async () => {
  await loadTestApp()
})

afterAll(async () => {
  await closeAllDatabases()
})
