/**
 * The kit's default look, as a fixture: its three token files byte for byte, and the font imports
 * and dependencies that load its faces. The look tooling (`packages/kit-tools/src/design/brand.mjs`,
 * `packages/kit-tools/bin/design-docs.mjs`) takes a KIT's look and applies it to a copy, so its
 * tests need the kit's look whatever checkout they run in: in an app with a theme of its own, the
 * checkout's token files are the app's, not the kit's. `apps/web/tests/kit-only/kit-look-fixture.test.ts`
 * holds this fixture to the kit's own files, in the kit repository.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

export const KIT_LOOK_DIR = path.join(__dirname, 'kit-look')

/** Each look file's place in a checkout, and its file in the fixture. */
export const KIT_LOOK_FILES = {
  'apps/web/src/shared/theme-tokens.css': 'theme-tokens.css',
  'apps/web/src/ui/theme.css': 'theme.css',
  'apps/web/src/ui/index.html': 'index.html',
  'apps/web/src/ui/main.tsx': 'main.tsx.txt',
  'apps/web/package.json': 'web-package.json',
} as const

export type KitLookPath = keyof typeof KIT_LOOK_FILES

/** A look file of the kit, by its path in a checkout. */
export const readKitLook = (rel: KitLookPath) =>
  readFileSync(path.join(KIT_LOOK_DIR, KIT_LOOK_FILES[rel]), 'utf8')

/** A throwaway kit checkout holding the look files at their places: what `--from <kit>` reads. */
export function kitLookCheckout(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'kit-look-'))
  for (const rel of Object.keys(KIT_LOOK_FILES) as KitLookPath[]) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), readKitLook(rel))
  }
  return dir
}
