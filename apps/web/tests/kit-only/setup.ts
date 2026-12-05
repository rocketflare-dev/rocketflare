/**
 * Per-file setup for the `kit-only` project: load the app the test kit drives (`tests/test-app.ts`)
 * when a test kit module the file imported reads it, as the other projects' setup files do.
 */

import { preloadTestApp } from '@rocketflare/kit-testkit/fixtures/test-app'
import { beforeAll } from 'vitest'

beforeAll(preloadTestApp)
