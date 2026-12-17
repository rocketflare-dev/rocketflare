/**
 * What the contracts packages import, and what their modules reach: `packages/shared` and the
 * kit's contracts package import only zod, their own siblings, type-only `@casl/ability` and
 * `@ag-ui/core` (both bundle into the browser AND load in the CLI); a plugin's or a domain's
 * contract never imports a composer at runtime; the kit's generic contracts never reach the app's unit lists; a
 * unit's contract never imports a type derived from the unit list. The scanner and its rules are
 * kit-tools' (`checks/shared-imports`; the rules over fixtures are kit-only,
 * `apps/web/tests/kit-only/shared-imports-rules.test.ts`).
 *
 * A kit check (the always tier), and an opinion in an app: what its contracts import is its
 * design, so a finding is a `⚠ [kit-check] shared-imports` line; the kit fails on every one (the
 * kit's contracts package held to its strict list). A package the app's `packages/shared` imports
 * on purpose is named in `apps/web/src/kit-checks.ts` under `sharedImports`, with the reason; an
 * entry no file imports fails.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { sharedImportsScan } from '@rocketflare/kit-tools/checks/shared-imports'
import { CONTRACT_PACKAGES, PACKAGE_SCOPE } from '@rocketflare/kit-tools/repository/source-roots'
import { beforeAll, describe, expect, it } from 'vitest'
import { kitCheckInput, kitChoice, unusedEntries } from '../../src/fixtures/kit-checks'
import { WEB_ROOT } from '../../src/fixtures/source-files'
import { scanTimeout } from '../../src/setup/latency'

const REPO_ROOT = path.resolve(WEB_ROOT, '../..')
const SHARED_ROOT = path.join(REPO_ROOT, 'packages/shared')

let own: Readonly<Record<string, string>> = {}
let scan = sharedImportsScan(REPO_ROOT)
beforeAll(async () => {
  own = await kitCheckInput('sharedImports')
  scan = sharedImportsScan(REPO_ROOT, own)
})

/** In the kit, the findings (expected empty); in an app, none, each written as a warning. */
const opinion = (problems: string[], fix?: string) => kitChoice('shared-imports', problems, fix)

/** A whole-tree scan's time limit: it grows with the files read (`scanTimeout`). */
const SCAN = scanTimeout(
  scan.contractRoots().flatMap(root => scan.sharedSources(root)).length,
  process.env
)

describe('packages/shared imports', () => {
  it(
    'names only allow-listed packages',
    () => {
      expect(
        opinion(
          scan.unlisted(),
          "A package packages/shared imports on purpose goes in apps/web/src/kit-checks.ts under `sharedImports`: { '<package>': '<why>' }."
        )
      ).toEqual([])
      // An app's entry names a package its shared code imports.
      const shared = scan
        .specifiers()
        .filter(s => s.root === SHARED_ROOT)
        .map(s => s.module)
      expect(
        unusedEntries(own, shared),
        'kit-checks.ts sharedImports: no file in packages/shared imports these — drop them'
      ).toEqual([])
    },
    SCAN
  )

  it(
    'keeps each restricted dependency in the file that justifies it',
    () => {
      const offenders = scan
        .specifiers()
        .filter(s => {
          const files = scan.allowedFor(s.root)[s.module]?.files
          return files && !files.includes(s.file)
        })
        .map(s => `${s.file} imports ${s.module}`)
      expect(opinion(offenders)).toEqual([])
    },
    SCAN
  )

  it(
    'keeps `@casl/ability` type-only',
    () => {
      const offenders = scan
        .specifiers()
        .filter(s => scan.allowedFor(s.root)[s.module]?.typeOnly && !s.typeOnly)
        .map(s => `${s.file} imports ${s.module} at runtime`)
      expect(opinion(offenders)).toEqual([])
    },
    SCAN
  )

  it('declares in each manifest only what its list allows', () => {
    // A runtime or peer dependency the list does not name would let an import of it through
    // pnpm's resolution even where the scan above is not looking (a generated or untracked file).
    const problems = scan.contractRoots().flatMap(root => {
      const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
      const declared = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies })
      const allowed = scan.allowedFor(root)
      return declared
        .filter(d => !(d in allowed) && !scan.pluginPackageAllowed(root, d, null))
        .map(d => `${path.relative(REPO_ROOT, root)}/package.json declares ${d}`)
    })
    expect(opinion(problems)).toEqual([])
  })
})

describe('the contracts modules', () => {
  it(
    'a plugin or domain module never imports a composer at runtime',
    () => {
      // A domain's contracts (`packages/shared/src/<domain>/`) are a unit's, as a plugin's are,
      // and close the same cycle.
      const offenders = scan
        .sharedSources()
        .filter(f => f.startsWith('src/plugins/') || scan.isUnitContract(f))
        .flatMap(file =>
          scan.composerOffenders(file, readFileSync(path.join(SHARED_ROOT, file), 'utf8'))
        )
      expect(
        opinion(
          offenders,
          'A plugin or domain module that imports a composer AT RUNTIME closes a cycle through ' +
            'the unit lists, and one side of it reads `undefined` at module evaluation. If you only ' +
            'need the type, use a whole-declaration `import type { X } from` — never ' +
            '`import { type X } from`, whose empty import clause may survive as a side-effect import.'
        )
      ).toEqual([])
    },
    SCAN
  )

  it(
    'the kit’s generic contracts name only zod and type-only @casl/ability',
    () => {
      // A sibling is reached by a relative path in place and by its package's name once moved; a
      // stub left at a moved module's old place re-exports the package and holds nothing else.
      const sibling = (module: string) =>
        CONTRACT_PACKAGES.some(name => module === `${PACKAGE_SCOPE}${name}`)
      const offenders = scan
        .specifiers()
        .filter(s =>
          scan.isKitRegistry(scan.treeKey(path.relative(REPO_ROOT, path.join(s.root, s.file))))
        )
        .filter(s => !scan.isStubFile(s.root, s.file))
        .filter(s => !(s.module === 'zod' || (s.module === '@casl/ability' && s.typeOnly)))
        .filter(s => !sibling(s.module))
        .map(s => `${s.file} imports ${s.module}`)
      expect(opinion(offenders)).toEqual([])
    },
    SCAN
  )

  it(
    'the kit’s generic contracts never reach the app’s unit lists',
    () => {
      expect(
        opinion(
          scan.kitClosureOffenders(scan.realSources()),
          'The kit’s generic contract code must compile with no app registered, so it may not ' +
            'import the unit lists, a unit, or a composer — even type-only and even through a ' +
            'sibling. Take what you need as an argument or a type parameter.'
        )
      ).toEqual([])
    },
    SCAN
  )

  it(
    'a shared file outside the app side never reaches a unit list',
    () => {
      expect(
        opinion(
          scan.appReachOffenders(scan.realSources()),
          'If it embeds a composed schema (`agentKeySchema`, `featureNameSchema`, a job ' +
            'envelope…), build it in the matching builder and have the composer export it; if it ' +
            'only carries a key, use the `…BaseSchema`.'
        )
      ).toEqual([])
    },
    SCAN
  )

  it(
    'a unit’s contract never imports a type derived from the unit list',
    () => {
      expect(
        opinion(
          scan.unitContractOffenders(scan.realSources()),
          'A unit’s contract literal is part of the unit tuple every closed union is derived from; ' +
            'mentioning one of those unions makes the tuple refer to itself (TS2456, or a list that ' +
            'widens to `any`). Use the plain contracts (`FeatureDefinition`, `JobVariant`, the base ' +
            'schemas) instead.'
        )
      ).toEqual([])
    },
    SCAN
  )
})
