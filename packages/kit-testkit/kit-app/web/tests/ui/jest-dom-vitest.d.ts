// The test kit's fixture app: a snapshot of the kit's `apps/web/tests/ui/jest-dom-vitest.d.ts`. Do not edit: it is written from the kit's own file.
/**
 * The jest-dom matchers on THIS package's vitest (5.x).
 *
 * `@testing-library/jest-dom/vitest` augments `declare module 'vitest'` from inside its own install
 * directory, where `vitest` resolves through pnpm's hidden hoist (`node_modules/.pnpm/node_modules`)
 * — to vitest 5 (apps/web) or vitest 4 (apps/evals) depending on install order. When it lands on 4,
 * every `toBeInTheDocument` here is a type error: the "flaky jest-dom matcher types" in CI. Declared
 * from apps/web, `vitest` resolves to apps/web's own, so the matchers attach to the right one
 * whatever pnpm hoisted.
 */
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers'

declare module 'vitest' {
  interface Assertion<T = any> extends TestingLibraryMatchers<any, T> {}
  interface AsymmetricMatchersContaining extends TestingLibraryMatchers<any, any> {}
}
