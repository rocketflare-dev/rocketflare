// The test kit's fixture app: a snapshot of the kit's `apps/web/tests/shared-setup.ts`. Do not edit: it is written from the kit's own file.
/**
 * Setup for the projects that share one module registry per worker (`api`, `api-fixtures`,
 * `config`): the app is loaded first, from its root, as the Worker loads it, before the test
 * file's own imports.
 *
 * Under a shared registry nothing a later file imports is evaluated again, so loading the app here
 * changes only the first file of each worker, and that file then meets the app exactly as every
 * later one does. It is what lets a plugin's test read the installed set while it is being
 * collected (a `describe.each` over every dashboard template the plugins contribute): the plugin
 * API reads the assembled app, and here it has been assembled. No file of these projects mocks a
 * module (a file that does is isolated: `@vitest-isolate`, or `uiNeedsIsolation` for config), so
 * nothing here can load a module before a mock of it exists. The isolated projects load the app
 * after a file's imports instead (`tests/test-app.ts`).
 */
import { loadTestApp } from '../../../src/fixtures/test-app'

await loadTestApp()
