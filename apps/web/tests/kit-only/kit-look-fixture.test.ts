/**
 * The look tooling's package tests (`packages/kit-tools/tests/config/keep-look.test.ts`,
 * `brand-look.test.ts`) run on a fixture of the kit's look, `fixtures/kit-look/`, because they
 * also run in copies, where the checkout's token files are the app's. This holds that fixture to
 * the kit's own files: the three token files byte for byte, and the fontsource imports and
 * dependencies that load its faces. Kit-only: in an app the checkout's look is the app's.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  KIT_LOOK_DIR,
  KIT_LOOK_FILES,
  readKitLook,
} from '../../../../packages/kit-tools/tests/config/fixtures/kit-look'

const REPO = path.resolve(__dirname, '../../../..')
const read = (rel: string) => readFileSync(path.join(REPO, rel), 'utf8')
const refresh = (rel: keyof typeof KIT_LOOK_FILES) =>
  `the kit's look changed: cp ${rel} ${path.relative(REPO, path.join(KIT_LOOK_DIR, KIT_LOOK_FILES[rel]))}`

const fontImports = (mainTsx: string) =>
  mainTsx.split('\n').filter(line => /^import ['"]@fontsource/.test(line))
const fontDependencies = (packageJson: string) =>
  Object.entries(JSON.parse(packageJson).dependencies ?? {}).filter(([name]) =>
    name.startsWith('@fontsource')
  )

describe("the kit's look fixture", () => {
  it.each([
    'apps/web/src/shared/theme-tokens.css',
    'apps/web/src/ui/theme.css',
    'apps/web/src/ui/index.html',
  ] as const)('%s is the kit’s file, byte for byte', rel => {
    expect(readKitLook(rel), refresh(rel)).toBe(read(rel))
  })

  it("imports and declares the kit's faces as the kit does", () => {
    const main = 'apps/web/src/ui/main.tsx'
    const pkg = 'apps/web/package.json'
    expect(fontImports(readKitLook(main))).toEqual(fontImports(read(main)))
    expect(fontImports(read(main)).length).toBeGreaterThan(0)
    expect(fontDependencies(readKitLook(pkg))).toEqual(fontDependencies(read(pkg)))
  })
})
