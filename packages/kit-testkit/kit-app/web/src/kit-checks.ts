// The test kit's fixture app: a snapshot of the kit's `apps/web/src/kit-checks.ts`. Do not edit: it is written from the kit's own file.
/**
 * This app's inputs to the kit's checks: the harm checks every app runs from the test kit
 * (`packages/kit-testkit/checks/`, the always tier; `docs/CONCEPTS.md` §13.6). What only the app
 * can say (an allow-list entry, a waiver) goes here, under the key of the check that reads it,
 * each entry with its reason. A key no check reads fails, and so does an entry without a reason.
 * Nothing in the Worker imports this file: the test kit loads it (`tests/test-app.ts`, `checks`).
 */
import { defineKitChecks } from '@rocketflare/kit-contracts/checks'

export default defineKitChecks({})
