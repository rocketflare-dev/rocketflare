/**
 * `packages/kit-tools/src/plugins/internal/units.mjs` — the boundary check over plugins and domains — against fixture trees,
 * one fault each: an internal import across domains, an undeclared dependency (a failure on a
 * domain, a warning on a plugin), dependsOn naming a plugin, a cycle, direct
 * table use (a warning), id and table collisions between a plugin and a domain, the examples'
 * shared namespace, a plugin importing a domain and core importing one, and a public function not
 * wrapped in `definePublic` (a failure in a domain, a warning in a plugin). The check over THIS
 * checkout is `packages/kit-testkit/checks/config/units.test.ts`.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  appDomainIds,
  dependencyCycles,
  domainPublicSites,
  incomingPluginFindings,
  readDomainDefinition,
  readUnits,
  type UnitFinding,
  unitFindings,
  unitIdProblem,
  unwrappedPublicExports,
} from '../../src/plugins/internal/units.mjs'

const roots: string[] = []
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true })
})

/** A repository with `files` (repo-relative path → text). */
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'units-'))
  roots.push(root)
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    writeFileSync(path.join(root, rel), text)
  }
  return root
}

const appTs = (...ids: string[]) =>
  `${ids.map((id, i) => `import { d${i} } from './${id}'`).join('\n')}\nexport const APP_DOMAINS = [${ids.map((_, i) => `d${i}`).join(', ')}] as const\n`

const domain = (id: string, extra = '', imports = '') =>
  `${imports}\nimport { defineDomain } from '@rocketflare/kit-sdk/domain'\nexport const d = defineDomain({ id: '${id}', shared: {} as never${extra} })\n`

const table = (exportName: string, name: string) =>
  `import { pgTable, text } from 'drizzle-orm/pg-core'\nexport const ${exportName} = pgTable('${name}', { id: text('id') })\n`

const fails = (f: UnitFinding[]) => f.filter(x => x.severity === 'fail').map(x => x.kind)

/** Two domains, `sales` depending on `hr`, each with one table and a public door. */
function twoDomains(
  salesImports: string,
  salesExtra = ", dependsOn: ['hr']"
): Record<string, string> {
  return {
    'apps/web/src/app.ts': appTs('hr', 'sales'),
    'apps/web/src/hr/index.ts': domain('hr'),
    'apps/web/src/hr/db/schema.ts': table('hrLeave', 'hr_leave'),
    'apps/web/src/hr/server/leave.ts': 'export const secret = 1\n',
    'apps/web/src/hr/public.ts':
      "import { definePublic } from '@rocketflare/kit-sdk/auth'\nexport { hrLeave } from './db/schema'\n" +
      "export const onLeave = definePublic('hr', async (caller: never) => [])\n",
    'apps/web/src/sales/index.ts': domain('sales', salesExtra),
    'apps/web/src/sales/db/schema.ts': table('salesLeads', 'sales_leads'),
    'apps/web/src/sales/server/routes.ts': `${salesImports}\nexport {}\n`,
  }
}

describe('reading the app from source', () => {
  it('finds the domains app.ts imports, in order, and nothing for a copy without app.ts', () => {
    const root = repo({ 'apps/web/src/app.ts': appTs('hr', 'sales') })
    expect(appDomainIds(root)).toEqual(['hr', 'sales'])
    expect(appDomainIds(repo({}))).toEqual([])
  })

  it('reads dependsOn, tablePrefix and tables as literals, and names a non-literal', () => {
    const read = readDomainDefinition(
      "defineDomain({ id: 'x', dependsOn: ['a', 'b'], tablePrefix: 'legacy_', tables: ['t'] })"
    )
    expect(read).toMatchObject({ found: true, dependsOn: ['a', 'b'], tablePrefix: 'legacy_' })
    expect(read.tables).toEqual(['t'])
    const bad = readDomainDefinition("defineDomain({ id: 'x', dependsOn: DEPS })")
    expect(bad.problems.map(p => p.property)).toEqual(['dependsOn'])
  })

  it('finds the domains that serve public sites, and the var each names as a literal', () => {
    const files = {
      'apps/web/src/app.ts': appTs('hr', 'docs', 'sales'),
      'apps/web/src/hr/index.ts': domain('hr', ", publicSites: { hostsVar: 'HR_HOSTS', hosts }"),
      'apps/web/src/docs/index.ts': domain('docs', ', publicSites: docsSite'),
      'apps/web/src/sales/index.ts': domain('sales'),
    }
    expect(domainPublicSites(repo(files)).map(({ id, hostsVar }) => [id, hostsVar])).toEqual([
      ['hr', 'HR_HOSTS'],
      ['docs', null],
    ])
  })
})

describe('imports between domains', () => {
  it('passes a call through the other domain’s public.ts along a declared edge', () => {
    const root = repo(twoDomains("import { onLeave } from '@/hr/public'"))
    expect(fails(unitFindings(root))).toEqual([])
  })

  it('fails an import of another domain’s internals', () => {
    const root = repo(twoDomains("import { secret } from '@/hr/server/leave'"))
    expect(fails(unitFindings(root))).toEqual(['internal-import'])
  })

  it('fails an import from a domain that dependsOn does not list', () => {
    const root = repo(twoDomains("import { onLeave } from '@/hr/public'", ''))
    const found = unitFindings(root)
    expect(fails(found)).toEqual(['undeclared-dependency'])
    expect(found[0]?.fix).toContain("add 'hr' to dependsOn")
  })

  /** `sales`' page imports `importer`, and `hr` has a UI door (`ui/public.tsx`) and a picker. */
  function uiDoor(
    importer: string,
    salesExtra?: string,
    file = 'apps/web/src/sales/ui/LeadsPage.tsx'
  ) {
    const files = twoDomains('', salesExtra)
    files['apps/web/src/hr/ui/public.tsx'] = "export { StaffPicker } from './StaffPicker'\n"
    files['apps/web/src/hr/ui/StaffPicker.tsx'] = 'export function StaffPicker() { return null }\n'
    files[file] = `${importer}\nexport {}\n`
    return repo(files)
  }

  it('passes a UI import of the other domain’s ui/public along a declared edge', () => {
    expect(fails(unitFindings(uiDoor("import { StaffPicker } from '@/hr/ui/public'")))).toEqual([])
  })

  it('fails the UI door without the edge, as the server door', () => {
    const found = unitFindings(uiDoor("import { StaffPicker } from '@/hr/ui/public'", ''))
    expect(fails(found)).toEqual(['undeclared-dependency'])
  })

  it('fails a deep import of the other domain’s UI', () => {
    const found = unitFindings(uiDoor("import { StaffPicker } from '@/hr/ui/StaffPicker'"))
    expect(fails(found)).toEqual(['internal-import'])
  })

  it('fails the UI door imported by the server half', () => {
    const found = unitFindings(
      uiDoor(
        "import { StaffPicker } from '@/hr/ui/public'",
        undefined,
        'apps/web/src/sales/server/routes.ts'
      )
    )
    expect(fails(found)).toEqual(['ui-door-from-server'])
  })

  it('fails a cycle in dependsOn', () => {
    const files = twoDomains("import { onLeave } from '@/hr/public'")
    files['apps/web/src/hr/index.ts'] = domain('hr', ", dependsOn: ['sales']")
    const found = unitFindings(repo(files))
    expect(fails(found)).toEqual(['cycle'])
    expect(found[0]?.problem).toContain('hr → sales → hr')
    expect(
      dependencyCycles([
        { id: 'a', dependsOn: ['b'] },
        { id: 'b', dependsOn: ['c'] },
        { id: 'c', dependsOn: ['a'] },
      ])
    ).toEqual([['a', 'b', 'c']])
  })

  it('fails dependsOn naming itself or a stranger, and accepts an installed plugin', () => {
    const files = twoDomains('', ", dependsOn: ['sales', 'nobody', 'orders']")
    files['apps/web/src/plugins/orders/index.ts'] = 'export const ordersServer = {}\n'
    const found = unitFindings(repo(files))
    expect(fails(found)).toEqual(['depends-on', 'depends-on'])
    expect(found.map(f => f.problem).join('\n')).toContain("'nobody', which is neither")
    expect(found.map(f => f.problem).join('\n')).not.toContain("'orders'")
  })

  it('warns, and only warns, on a plugin import its dependsOn does not list', () => {
    const withPlugin = (
      extra: string,
      imports = "import { listOrders } from '@/plugins/orders'"
    ) => {
      const files = twoDomains(imports, extra)
      files['apps/web/src/plugins/orders/index.ts'] =
        "import { definePublic } from '@rocketflare/kit-sdk/auth'\n" +
        "export const listOrders = definePublic('orders', async (caller: never) => [])\n"
      files['apps/web/tests/sales/api/orders.test.ts'] = `${imports}\nexport {}\n`
      return unitFindings(repo(files))
    }
    const undeclared = withPlugin('')
    expect(fails(undeclared)).toEqual([])
    // Once, for the source file: a domain's own tests importing the plugin are no data flow.
    expect(undeclared.map(f => [f.severity, f.kind, f.file])).toEqual([
      ['warn', 'undeclared-plugin-dependency', 'apps/web/src/sales/server/routes.ts'],
    ])
    expect(undeclared[0]?.fix).toContain("add 'orders' to dependsOn")
    expect(withPlugin(", dependsOn: ['orders']")).toEqual([])
  })

  it('fails no cycle through a plugin, which declares no edges', () => {
    const files = twoDomains(
      "import { onLeave } from '@/hr/public'",
      ", dependsOn: ['hr', 'orders']"
    )
    files['apps/web/src/plugins/orders/index.ts'] = 'export const ordersServer = {}\n'
    expect(fails(unitFindings(repo(files)))).toEqual([])
  })

  it('warns, and only warns, on another domain’s table objects — imported or re-exported', () => {
    const direct = unitFindings(repo(twoDomains("import { hrLeave } from '@/hr/db/schema'")))
    expect(fails(direct)).toEqual([])
    expect(direct.map(f => [f.severity, f.kind])).toEqual([['warn', 'table-use']])
    expect(direct[0]?.problem).toContain('hr_leave')
    expect(direct[0]?.fix).toContain("'@/hr/public'")
    const throughDoor = unitFindings(repo(twoDomains("import { hrLeave } from '@/hr/public'")))
    expect(throughDoor.map(f => [f.severity, f.kind])).toEqual([['warn', 'table-use']])
  })

  it('fails a domain reaching the kit outside the declared entries', () => {
    const root = repo(twoDomains("import { getDb } from '@/db/client'"))
    expect(fails(unitFindings(root))).toEqual(['kit-import'])
  })

  it('lets a domain’s test mark the tab stale through the test kit, never kit-ui’s store', () => {
    const SHELL_TEST = 'apps/web/tests/sales/ui/sales-shell.test.tsx'
    const through = twoDomains("import { onLeave } from '@/hr/public'")
    through[SHELL_TEST] =
      "import { markAppStale, resetAppVersion } from '@testkit/integration'\n" +
      "import { markAppStale as mark } from '@rocketflare/kit-testkit/fixtures/ui'\n" +
      "import { UpdateBanner, useAppStale } from '@rocketflare/kit-sdk/ui-kit'\nexport {}\n"
    expect(unitFindings(repo(through)).filter(f => f.file === SHELL_TEST)).toEqual([])
    const store = twoDomains("import { onLeave } from '@/hr/public'")
    store[SHELL_TEST] =
      "import { noteServerBuild } from '@rocketflare/kit-ui/api/app-version'\nexport {}\n"
    const refused = unitFindings(repo(store)).filter(f => f.severity === 'fail')
    expect(refused.map(f => [f.unit, f.kind, f.file])).toEqual([
      ['sales', 'kit-import', SHELL_TEST],
    ])
  })

  it("points a domain's test at the test kit, naming what it imported", () => {
    const TEST = 'apps/web/tests/sales/api/run.test.ts'
    const files = twoDomains("import { onLeave } from '@/hr/public'")
    files[TEST] =
      "import { noteServerBuild } from '@rocketflare/kit-ui/api/app-version'\nexport {}\n"
    const [found] = unitFindings(repo(files)).filter(f => f.file === TEST)
    expect(found?.fix).toContain('grep -w noteServerBuild docs/kit-testkit/llms.txt')
  })
})

describe('page slots (UiPlugin.sections)', () => {
  const salesUi = (slot: string) =>
    "import { lazy } from 'react'\n" +
    `export const ui = { sections: [{ id: 's', slot: ${slot}, Component: lazy(() => import('./S')) }] }\n`
  const hostPage = (slot: string) =>
    "import { UnitSections } from '@rocketflare/kit-sdk/ui-kit'\n" +
    `export const P = () => <UnitSections slot=${slot} recordType="hr:leave" recordId="1" />\n`

  it('passes a section on a slot of a unit in dependsOn, and the host rendering its own slot', () => {
    const files = twoDomains('')
    files['apps/web/src/sales/ui/index.tsx'] = salesUi("'hr.leave-request'")
    files['apps/web/src/hr/ui/pages/Leave.tsx'] = hostPage('"hr.leave-request"')
    expect(fails(unitFindings(repo(files)))).toEqual([])
  })

  it('passes a section on its own slot with no edge at all', () => {
    const files = twoDomains('', '')
    files['apps/web/src/sales/ui/index.tsx'] = salesUi("'sales.lead'")
    expect(fails(unitFindings(repo(files)))).toEqual([])
  })

  it('fails a section on a slot of a domain dependsOn does not list', () => {
    const files = twoDomains('', '')
    files['apps/web/src/sales/ui/index.tsx'] = salesUi("'hr.leave-request'")
    const found = unitFindings(repo(files))
    expect(fails(found)).toEqual(['undeclared-dependency'])
    expect(found[0]?.problem).toContain("fills the slot 'hr.leave-request'")
    expect(found[0]?.fix).toContain("add 'hr' to dependsOn")
  })

  it('fails a slot of no unit, and one that is not a literal', () => {
    const files = twoDomains('')
    files['apps/web/src/sales/ui/index.tsx'] = salesUi("'billing.invoice'")
    expect(unitFindings(repo(files)).find(f => f.kind === 'slot')?.problem).toContain(
      "'billing', which is no unit"
    )
    files['apps/web/src/sales/ui/index.tsx'] = salesUi('SLOT')
    expect(fails(unitFindings(repo(files)))).toEqual(['slot'])
  })

  it('fails a plugin filling a domain’s slot', () => {
    const files = twoDomains('')
    files['apps/web/src/plugins/notes/ui/index.tsx'] = salesUi("'hr.leave-request'")
    expect(fails(unitFindings(repo(files)))).toEqual(['plugin-imports-domain'])
  })

  it('fails a sections list the check cannot read: a const, a spread, an identifier, a concat', () => {
    const section = "{ id: 's', slot: 'hr.leave-request', Component: lazy(() => import('./S')) }"
    const head = "import { lazy } from 'react'\n"
    for (const [label, body] of [
      ['a const array', `const S = [${section}]\nexport const ui = { routes: [], sections: S }\n`],
      ['a spread', `const S = [${section}]\nexport const ui = { sections: [...S] }\n`],
      ['an identifier entry', `const s = ${section}\nexport const ui = { sections: [s] }\n`],
      ['a concat', `const S = [${section}]\nexport const ui = { sections: [].concat(S) }\n`],
      [
        'a shorthand',
        `const sections = [${section}]\nexport const ui = { routes: [], sections }\n`,
      ],
      [
        'a spread inside an entry',
        `const s = ${section}\nexport const ui = { sections: [{ ...s, id: 't' }] }\n`,
      ],
      [
        'a non-literal slot',
        `const slot = 'hr.leave-request'\nexport const ui = { sections: [{ id: 's', slot, Component: () => null }] }\n`,
      ],
    ]) {
      const files = twoDomains('', '')
      files['apps/web/src/sales/ui/index.tsx'] = head + body
      expect(fails(unitFindings(repo(files))), label).toContain('slot')
    }
  })

  it('leaves a plugin’s own unrelated `sections` alone outside its UI entry', () => {
    const files = twoDomains('', '')
    files['apps/web/src/sales/ui/pages/Toc.tsx'] =
      'export const toc = (part: { sections: string[] }) => ({ sections: part.sections })\n'
    expect(fails(unitFindings(repo(files)))).toEqual([])
  })

  it('reads no file under a plugin package’s skills/: a skill’s script is not unit source', () => {
    const files = twoDomains('', '')
    files['packages/plugin-orders/package.json'] = '{ "name": "@x/plugin-orders" }\n'
    files['packages/plugin-orders/src/server.ts'] = 'export const s = 1\n'
    // A UI-looking object with a `sections` the check cannot read: a failure in unit source.
    const script = 'const sections = []\nexport const page = { nav: [], sections }\n'
    files['packages/plugin-orders/skills/orders-migrate/extract.js'] = script
    const root = repo(files)
    const orders = readUnits(root).find(u => u.id === 'orders')
    expect(orders?.files).toEqual(['packages/plugin-orders/src/server.ts'])
    expect(fails(unitFindings(root))).toEqual([])
    // The same script under src/ is read, and fails.
    files['packages/plugin-orders/src/extract.js'] = script
    expect(fails(unitFindings(repo(files)))).toEqual(['slot'])
  })

  it('fails UnitSections rendered under an alias or a namespace on a slot not its own', () => {
    const page = (imp: string, tag: string) =>
      `${imp}\nexport const P = () => <${tag} slot="hr.leave-request" recordType="x" recordId="1" />\n`
    for (const [imp, tag] of [
      ["import { UnitSections as Slot } from '@rocketflare/kit-sdk/ui-kit'", 'Slot'],
      ["import * as K from '@rocketflare/kit-sdk/ui-kit'", 'K.UnitSections'],
    ]) {
      const files = twoDomains('')
      files['apps/web/src/sales/ui/pages/Leads.tsx'] = page(imp as string, tag as string)
      expect(fails(unitFindings(repo(files))), tag).toEqual(['slot'])
    }
  })

  it('fails UnitSections used other than as a JSX tag', () => {
    const files = twoDomains('')
    files['apps/web/src/sales/ui/pages/Leads.tsx'] =
      "import { createElement } from 'react'\nimport { UnitSections } from '@rocketflare/kit-sdk/ui-kit'\n" +
      "export const P = () => createElement(UnitSections, { slot: 'hr.leave-request' })\n"
    expect(fails(unitFindings(repo(files)))).toEqual(['slot'])
  })

  it('fails a unit rendering a slot that is not its own', () => {
    const files = twoDomains('')
    files['apps/web/src/sales/ui/pages/Leads.tsx'] = hostPage('"hr.leave-request"')
    const found = unitFindings(repo(files))
    expect(fails(found)).toEqual(['slot'])
    expect(found[0]?.fix).toContain("'sales.<name>'")
  })
})

describe('plugins and domains together', () => {
  it('fails a plugin and a domain sharing an id', () => {
    const files = twoDomains('')
    files['apps/web/src/plugins/hr/index.ts'] = 'export const hrServer = {}\n'
    expect(fails(unitFindings(repo(files)))).toContain('id-collision')
  })

  it('fails a plugin table inside a domain’s namespace, and passes an exact tables list', () => {
    const files = twoDomains('')
    files['apps/web/src/plugins/hr-tools/db/schema.ts'] = table('tools', 'hr_tools')
    expect(fails(unitFindings(repo(files)))).toEqual(['table-namespace-collision'])
    files['apps/web/src/hr/index.ts'] = domain('hr', ", tables: ['hr_leave']")
    expect(fails(unitFindings(repo(files)))).toEqual([])
  })

  it('fails two units defining one table name — examples included', () => {
    const files = twoDomains('')
    files['apps/web/src/sales/db/more.ts'] = table('dup', 'hr_leave')
    expect(fails(unitFindings(repo(files)))).toEqual(
      expect.arrayContaining(['table-collision', 'table-namespace'])
    )
  })

  it('lets the kit’s examples share the example_ namespace, and nobody else', () => {
    const files = {
      'apps/web/src/app.ts': appTs('example-hr'),
      'apps/web/src/example-hr/index.ts': domain('example-hr'),
      'apps/web/src/example-hr/db/schema.ts': table('leave', 'example_leave'),
      'apps/web/src/plugins/example-feature/db/schema.ts': table('notes', 'example_notes'),
    }
    const root = repo(files)
    expect(fails(unitFindings(root))).toEqual(['table-namespace-collision'])
    const manifest = {
      kit: { repo: 'https://github.com/o/kit.git' },
      surfaces: [
        { id: 'example-hr', kind: 'example' },
        { id: 'example-feature', kind: 'plugin', source: { repo: 'https://github.com/o/kit' } },
      ],
    }
    expect(readUnits(root, { manifest }).map(u => u.example)).toEqual([true, true])
    expect(fails(unitFindings(root, { manifest }))).toEqual([])
    // An app that fetches the kit from its own mirror: the vendored plugin still names the kit's
    // repository, whose name is the kit's.
    const mirrored = {
      kit: { name: 'kit', repo: 'git@git.example.internal:mirrors/upstream-kit.git' },
      surfaces: manifest.surfaces,
    }
    expect(readUnits(root, { manifest: mirrored }).map(u => u.example)).toEqual([true, true])
    // Another repository's plugin with no subfolder is not the kit's.
    const other = {
      kit: { name: 'kit', repo: 'https://github.com/o/kit.git' },
      surfaces: [
        { id: 'example-hr', kind: 'example' },
        { id: 'example-feature', kind: 'plugin', source: { repo: 'https://github.com/o/other' } },
      ],
    }
    expect(readUnits(root, { manifest: other }).map(u => [u.id, u.example])).toEqual([
      ['example-feature', false],
      ['example-hr', true],
    ])
  })

  it('fails a domain table outside its own namespace', () => {
    const files = twoDomains('')
    files['apps/web/src/sales/db/schema.ts'] = table('leads', 'leads')
    expect(fails(unitFindings(repo(files)))).toEqual(['table-namespace'])
  })

  it('fails a plugin importing an app domain, and kit core importing one', () => {
    const files = twoDomains('')
    files['apps/web/src/plugins/orders/index.ts'] = "import { onLeave } from '@/hr/public'\n"
    files['apps/web/src/api/routes/thing.ts'] = "import { onLeave } from '../../hr/public'\n"
    expect(fails(unitFindings(repo(files))).sort()).toEqual([
      'core-imports-domain',
      'plugin-imports-domain',
    ])
  })

  describe('a plugin’s app/ folder, which is the app’s own code', () => {
    const APP = 'apps/web/src/plugins/orders/app/index.ts'
    const SUPPORT = 'apps/web/src/plugins/orders/tests/api/routes/support/cases.ts'
    /** The app of `twoDomains` with a blocks entry on `hr`, and one plugin file importing `text`. */
    const withImport = (file: string, text: string, more: Record<string, string> = {}) =>
      unitFindings(
        repo({
          ...twoDomains(''),
          'packages/shared/src/hr/index.ts': 'export const HR = 1\n',
          'packages/shared/src/hr/deep.ts': 'export const DEEP = 1\n',
          'apps/web/src/hr/blocks/index.ts': "export { teamBlock } from './team'\n",
          'apps/web/src/hr/blocks/team.tsx':
            "import type { secret } from '../server/leave'\nexport const teamBlock = { load: () => import('../server/leave') }\n",
          'apps/web/tests/hr/support/people.ts': 'export const people = 1\n',
          'apps/web/tests/hr/api/hr.test.ts': 'export const t = 1\n',
          ...more,
          [file]: `${text}\n`,
        })
      )

    it.each([
      ["import { onLeave } from '@/hr/public'"],
      ["import { teamBlock } from '@/hr/blocks'"],
      ["import { teamBlock } from '@/hr/blocks/index'"],
      ["import { HR } from '@rocketflare/shared/hr/index'"],
    ])('may write %s, and the plugin’s own code may not', line => {
      expect(fails(withImport(APP, line))).toEqual([])
      expect(fails(withImport(SUPPORT, line))).toEqual([])
      for (const own of [
        'apps/web/src/plugins/orders/server.ts',
        'apps/web/src/plugins/orders/api/app/routes.ts',
        'apps/web/src/plugins/orders/tests/api/orders.test.ts',
        'packages/plugin-orders/src/app/index.ts',
        'packages/plugin-orders/tests/support/cases.ts',
      ]) {
        expect(fails(withImport(own, line)), own).toEqual(['plugin-imports-domain'])
      }
    })

    it.each([
      ["import { secret } from '@/hr/server/leave'"],
      ["import { hrLeave } from '@/hr/db/schema'"],
      ["import { teamBlock } from '@/hr/blocks/team'"],
      ["import { d } from '@/hr'"],
      ["import { P } from '@/hr/ui/public'"],
      ["import { DEEP } from '@rocketflare/shared/hr/deep'"],
      ["import { t } from '../../../../tests/hr/api/hr.test'"],
    ])('may not write %s, and the message names the entries', line => {
      const found = withImport(APP, line).filter(f => f.severity === 'fail')
      expect(found.map(f => f.kind)).toEqual(['plugin-imports-domain'])
      expect(found[0]?.fix).toContain("'@/hr/public' and '@/hr/blocks'")
    })

    it('lets a test’s support/ read the domain’s own test support, which app/ may not', () => {
      const climb = (up: string) => `import { people } from '${up}tests/hr/support/people'`
      expect(fails(withImport(SUPPORT, climb('../../../../../../../')))).toEqual([])
      expect(fails(withImport(APP, climb('../../../../')))).toEqual(['plugin-imports-domain'])
      const test = "import { t } from '../../../../../../../tests/hr/api/hr.test'"
      expect(fails(withImport(SUPPORT, test))).toEqual(['plugin-imports-domain'])
    })

    it('fails an entry of a folder that is no domain of this app', () => {
      const found = withImport(APP, "import { x } from '@/misc/public'", {
        'apps/web/src/misc/public.ts': 'export const x = 1\n',
      }).filter(f => f.severity === 'fail')
      expect(found.map(f => f.problem).join()).toContain("'misc' is no domain of this app")
    })

    it('keeps a domain’s server half out of what the browser loads', () => {
      const split = (more: Record<string, string>, text = "import { b } from '@/hr/blocks'") =>
        withImport(APP, text, more).filter(f => f.kind === 'browser-imports-server')
      // A type, and an import() inside a loader, stay: the fixture's own block has both.
      expect(split({})).toEqual([])
      const block = {
        'apps/web/src/hr/blocks/team.tsx': "import { secret } from '../server/leave'\n",
      }
      expect(split(block)).toMatchObject([{ unit: 'hr', file: 'apps/web/src/hr/blocks/team.tsx' }])
      // `public.ts` is for the server half of app/: a page that loads that file is told so.
      const door = "import { onLeave } from '@/hr/public'"
      expect(split({}, door)).toEqual([])
      const page = {
        'apps/web/src/plugins/orders/ui/pages/Orders.tsx': "import * as app from '../../app'\n",
      }
      expect(split(page, door)).toMatchObject([{ unit: 'orders', file: APP }])
      expect(split(page, "const f = async () => (await import('@/hr/public')).onLeave")).toEqual([])
    })
  })

  it('holds a kit package and a plugin package to the same rules (packages/kit-*, packages/plugin-*)', () => {
    const files = twoDomains('')
    files['packages/kit-core/src/members.ts'] =
      "import { onLeave } from '../../../apps/web/src/hr/public'\n"
    files['packages/plugin-orders/src/index.ts'] = "import { onLeave } from '@/hr/public'\n"
    const root = repo(files)
    expect(readUnits(root).map(u => `${u.kind}:${u.id}`)).toEqual([
      'plugin:orders',
      'domain:hr',
      'domain:sales',
    ])
    expect(fails(unitFindings(root)).sort()).toEqual([
      'core-imports-domain',
      'plugin-imports-domain',
    ])
    // A plugin package's table inside a domain's namespace is the same collision.
    files['packages/plugin-orders/src/db/schema.ts'] = table('ordersLeave', 'hr_orders')
    expect(fails(unitFindings(repo(files)))).toContain('table-namespace-collision')
    // A domain reaching a kit package past the declared ones is the declared-entry rule.
    const deep = twoDomains("import { x } from '@rocketflare/kit-core/members'")
    deep['packages/kit-core/src/members.ts'] = 'export const x = 1\n'
    expect(fails(unitFindings(repo(deep)))).toEqual(['kit-import'])
    const declared = twoDomains("import { x } from '@rocketflare/kit-sdk'")
    declared['packages/kit-sdk/src/index.ts'] = 'export const x = 1\n'
    expect(fails(unitFindings(repo(declared)))).toEqual([])
  })

  it('reads a plugin package’s tables wherever they are, and fails one another plugin or the kit defines', () => {
    const files = twoDomains('')
    files['packages/plugin-orders/src/schema/orders.ts'] = table('orders', 'orders_lines')
    files['packages/plugin-orders/tests/api/fixture.ts'] = table('fixture', 'notes_items')
    files['packages/plugin-notes/src/schema/notes.ts'] = table('notes', 'notes_items')
    files['packages/kit-core/src/identity/tables/users.ts'] = table('users', 'users')
    files['packages/kit-core/tests/config/fixture.ts'] = table('fixture', 'orders_lines')
    const root = repo(files)
    expect(
      readUnits(root)
        .find(u => u.id === 'orders')
        ?.definedTables.map(t => t.name)
    ).toEqual(['orders_lines'])
    // A test's fixture table and a kit test's are never migrated: no collision.
    expect(fails(unitFindings(root))).toEqual([])

    // A renamed table landing on another plugin's name: both are named, each with the other.
    files['packages/plugin-orders/src/schema/orders.ts'] = table('orders', 'notes_items')
    const clash = unitFindings(repo(files)).filter(f => f.kind === 'table-collision')
    expect(clash.map(f => [f.unit, f.table, f.others])).toEqual([
      ['notes', 'notes_items', ['orders']],
      ['orders', 'notes_items', ['notes']],
    ])
    expect(clash[1]?.problem).toBe("defines the table notes_items, which 'notes' also defines")

    // …or on the kit's.
    files['packages/plugin-orders/src/schema/orders.ts'] = table('orders', 'users')
    const kit = unitFindings(repo(files)).filter(f => f.kind === 'table-kit-collision')
    expect(kit.map(f => [f.unit, f.file])).toEqual([
      ['orders', 'packages/plugin-orders/src/schema/orders.ts'],
    ])
    expect(kit[0]?.problem).toBe(
      'defines the table users, which the kit (packages/kit-core/src/identity/tables/users.ts) also defines'
    )
  })

  it('refuses a plugin install whose id or tables a domain already holds', () => {
    const root = repo(twoDomains(''))
    expect(
      incomingPluginFindings(root, { id: 'hr', schema: { tables: [] } }).map(f => f.kind)
    ).toEqual(['id-collision'])
    expect(
      incomingPluginFindings(root, { id: 'leave', schema: { tables: ['hr_absences'] } }).map(
        f => f.kind
      )
    ).toEqual(['table-namespace-collision'])
    expect(
      incomingPluginFindings(root, { id: 'orders', schema: { tables: ['orders_x'] } })
    ).toEqual([])
  })
})

describe('inside a plugin put together by a scaffold assembly', () => {
  const P = 'apps/web/src/plugins/orders'
  const manifest = (scaffold: Record<string, unknown>) =>
    JSON.stringify({ id: 'orders', paths: [`${P}/**`], scaffold })
  const ASSEMBLED = {
    files: [`${P}/api/**`, `${P}/ui/pages/**`],
    assembly: { server: `${P}/server.ts`, ui: `${P}/ui.ts` },
  }
  const plugin = (over: Record<string, string> = {}) => ({
    [`${P}/plugin.json`]: manifest(ASSEMBLED),
    [`${P}/index.ts`]: 'export const ordersEngine = {}\n',
    [`${P}/services/orders.ts`]: 'export const listOrders = () => []\n',
    [`${P}/public.ts`]: "export { listOrders } from './services/orders'\n",
    [`${P}/api/routes.ts`]:
      "import { listOrders } from '../public'\nexport const ordersRouter = listOrders\n",
    [`${P}/server.ts`]:
      "import { ordersRouter } from './api/routes'\nimport { ordersEngine } from './index'\nexport const ordersServer = { ...ordersEngine, ordersRouter }\n",
    [`${P}/ui/engine.ts`]: 'export const ordersUiEngine = {}\n',
    [`${P}/ui.ts`]:
      "import { ordersUiEngine } from './ui/engine'\nexport const ordersUi = { ...ordersUiEngine }\n",
    ...over,
  })
  const inside = (files: Record<string, string>) =>
    unitFindings(repo(files)).filter(f => f.kind === 'engine-imports-scaffold')

  it('lets the assembly import both halves, and the scaffold reach the engine', () => {
    expect(inside(plugin())).toEqual([])
  })

  it('fails an engine file importing a scaffold file, however it names it', () => {
    for (const [file, text] of [
      [
        `${P}/index.ts`,
        "import { ordersRouter } from './api/routes'\nexport const ordersEngine = { ordersRouter }\n",
      ],
      [`${P}/services/orders.ts`, "export { ordersServer } from '../server'\n"],
      [
        `${P}/ui/engine.ts`,
        "import { ordersUi } from '../ui'\nexport const ordersUiEngine = { ordersUi }\n",
      ],
    ] as const) {
      const found = inside(plugin({ [file]: text }))
      expect(
        found.map(f => [f.severity, f.file]),
        file
      ).toEqual([['fail', file]])
    }
  })

  it('leaves a test alone, and a plugin of the older shape (its engine imports its mounts)', () => {
    const test = `${P}/tests/api/orders.test.ts`
    expect(inside(plugin({ [test]: "import { ordersRouter } from '../../api/routes'\n" }))).toEqual(
      []
    )
    const older = plugin({
      [`${P}/plugin.json`]: manifest({
        files: [`${P}/api/**`],
        mounts: { server: `${P}/api/routes.ts` },
      }),
      [`${P}/index.ts`]:
        "import { ordersRouter } from './api/routes'\nexport const ordersEngine = { ordersRouter }\n",
    })
    expect(inside(older)).toEqual([])
  })

  it('reads the manifest at a plugin package’s root too', () => {
    const files = {
      'packages/plugin-orders/package.json': JSON.stringify({ name: '@x/plugin-orders' }),
      'packages/plugin-orders/plugin.json': JSON.stringify({
        id: 'orders',
        scaffold: { files: [`${P}/api/**`], assembly: { server: `${P}/server.ts` } },
      }),
      'packages/plugin-orders/src/server.ts':
        "import { ordersRouter } from '../../../apps/web/src/plugins/orders/api/routes'\nexport const e = ordersRouter\n",
      [`${P}/api/routes.ts`]: 'export const ordersRouter = 1\n',
      [`${P}/server.ts`]:
        "import { e } from '../../../../../packages/plugin-orders/src/server'\nexport const s = e\n",
    }
    expect(inside(files).map(f => f.file)).toEqual(['packages/plugin-orders/src/server.ts'])
  })
})

describe('public functions', () => {
  const withPublic = (text: string, extra: Record<string, string> = {}) => {
    const files = { ...twoDomains("import { onLeave } from '@/hr/public'"), ...extra }
    files['apps/web/src/hr/public.ts'] = text
    return repo(files)
  }
  const header = "import { definePublic } from '@rocketflare/kit-sdk/auth'\n"

  it('passes definePublic functions, types, constants, classes and the shared contracts', () => {
    const root = withPublic(
      header +
        "import { z } from 'zod'\n" +
        "export type { Leave } from '@rocketflare/shared/hr/index'\n" +
        "export { LeaveSchema, formatLeave } from '@rocketflare/shared/hr/index'\n" +
        'export interface Caller { db: unknown }\n' +
        "export const HR_ID = 'hr'\n" +
        'export const Query = z.object({ on: z.string() })\n' +
        'export class HrError extends Error {}\n' +
        "export const onLeave = definePublic('hr', async (caller: never) => [])\n" +
        "export { approve } from './server/approve'\n",
      {
        'apps/web/src/hr/server/approve.ts': `${header}export const approve = definePublic('hr', async (c: never) => true)\n`,
      }
    )
    expect(fails(unitFindings(root))).toEqual([])
  })

  it('fails a domain function that is not wrapped, however it is exported', () => {
    const root = withPublic(
      header +
        'export async function onLeave() { return [] }\n' +
        'export const arrow = async () => 1\n' +
        'const later = () => 2\n' +
        'export { later }\n' +
        'export const api = { read: async () => 3 }\n' +
        "export { approve } from './server/approve'\n" +
        "export * from './server/approve'\n",
      { 'apps/web/src/hr/server/approve.ts': 'export function approve() { return true }\n' }
    )
    const found = unitFindings(root).filter(f => f.kind === 'public-unwrapped')
    expect(found.every(f => f.severity === 'fail')).toBe(true)
    expect(found.map(f => f.problem.match(/'([^']+)' without/)?.[1] ?? '*')).toEqual([
      'onLeave',
      'arrow',
      'later',
      'api',
      'approve',
      '*',
    ])
    expect(found[0]?.fix).toContain("definePublic('hr'")
  })

  it('passes a pure SQL builder (sync, declared to return SQL), and only that', () => {
    const root = withPublic(
      header +
        "import { type SQL, sql } from 'drizzle-orm'\n" +
        "import type * as d from 'drizzle-orm'\n" +
        'export function forReviewSql(tenantId: string): SQL { return sql`x` }\n' +
        'export const countSql = (id: string): SQL<number> => sql`y`\n' +
        'export const qualified = (): d.SQL => sql`z`\n' +
        "export { fromSibling } from './server/sql'\n" +
        // Not exempt: async, an inferred return type, another type named like it.
        'export async function asyncSql(): Promise<SQL> { return sql`a` }\n' +
        'export const inferred = () => sql`b`\n' +
        'export const notSql = (): SQLite => null as never\n',
      {
        'apps/web/src/hr/server/sql.ts':
          "import { type SQL, sql } from 'drizzle-orm'\nexport function fromSibling(): SQL { return sql`c` }\n",
      }
    )
    const found = unitFindings(root).filter(f => f.kind === 'public-unwrapped')
    expect(found.map(f => f.problem.match(/'([^']+)' without/)?.[1])).toEqual([
      'asyncSql',
      'inferred',
      'notSql',
    ])
  })

  it('fails a plugin’s unwrapped published function too, where objects are not read', () => {
    const root = repo({
      'apps/web/src/plugins/orders/index.ts':
        'export function ordersClient() { return 1 }\n' +
        'export const ordersServer = { mounts: [], tools: () => [] }\n',
    })
    const found = unitFindings(root).filter(f => f.kind === 'public-unwrapped')
    expect(found.map(f => [f.severity, f.unit])).toEqual([['fail', 'orders']])
    expect(
      unwrappedPublicExports(root, 'apps/web/src/plugins/orders/index.ts', { objects: false })
    ).toEqual([{ name: 'ordersClient', line: 1, what: 'function' }])
  })
})

describe('ids', () => {
  it('reserves core, kit and app, and the names of the kit’s own modules', () => {
    for (const id of ['core', 'kit', 'app']) expect(unitIdProblem(id)).toContain('reserved')
    expect(unitIdProblem('api')).toContain('kit module')
    expect(unitIdProblem('units')).toContain('kit module')
    expect(unitIdProblem('expenses')).toBeNull()
    expect(unitIdProblem('Sales')).not.toBeNull()
  })
})

describe('kit-internal imports', () => {
  const internalWarns = (f: UnitFinding[]) =>
    f.filter(x => x.kind === 'kit-internal-import').map(x => `${x.severity} ${x.unit} ${x.file}`)

  it('warns the app’s own code, a test included, and never fails it', () => {
    const files = twoDomains("import { onLeave } from '@/hr/public'")
    files['apps/web/src/api/routes/x.ts'] =
      "import { flags } from '@rocketflare/kit-core/features/internal/flags'\nexport {}\n"
    files['apps/web/tests/api/x.test.ts'] =
      "import { a } from '@rocketflare/kit-agents/runtime/internal/replay'\nexport {}\n"
    files['apps/web/src/api/routes/y.ts'] =
      "import { members } from '@rocketflare/kit-core/org/members'\nexport {}\n"
    const found = unitFindings(repo(files))
    expect(fails(found)).toEqual([])
    expect(internalWarns(found)).toEqual([
      'warn app apps/web/src/api/routes/x.ts',
      'warn app apps/web/tests/api/x.test.ts',
    ])
  })

  it('warns a plugin, and a domain through a declared entry; the domain rule still fails the rest', () => {
    const files = twoDomains(
      "import { onLeave } from '@/hr/public'\n" +
        "import { x } from '@rocketflare/kit-contracts/ai/internal/decisions'\n" +
        "import { y } from '@rocketflare/kit-core/features/internal/flags'"
    )
    files['apps/web/src/plugins/orders/index.ts'] =
      "import { z } from '@rocketflare/kit-ui/navigation/internal/nav-config'\nexport const ordersServer = {}\n"
    const found = unitFindings(repo(files))
    expect(internalWarns(found)).toEqual([
      'warn orders apps/web/src/plugins/orders/index.ts',
      'warn sales apps/web/src/sales/server/routes.ts',
    ])
    expect(fails(found)).toEqual(['kit-import'])
  })

  it('skips the kit repository’s own white-box tests', () => {
    const files = twoDomains("import { onLeave } from '@/hr/public'")
    files['apps/web/tests/kit-only/x.test.ts'] =
      "import { a } from '@rocketflare/kit-agents/runtime/internal/replay'\nexport {}\n"
    expect(internalWarns(unitFindings(repo(files)))).toEqual([])
  })
})

describe('outside mounts', () => {
  const outsideWarns = (f: UnitFinding[]) =>
    f.filter(x => x.kind === 'outside-mount').map(x => `${x.severity} ${x.unit} ${x.problem}`)

  it('lists each one a domain or a plugin declares as a warning naming the path and the reason', () => {
    const files = twoDomains("import { onLeave } from '@/hr/public'")
    files['apps/web/src/hr/index.ts'] = domain(
      'hr',
      ",\n  outsideMounts: [{ path: '/api/payroll-vendor/webhook', router: r, access: 'public', reason: 'fixed in the payroll vendor console' }]"
    )
    files['apps/web/src/plugins/orders/server.ts'] = [
      'export const ordersServer = withRoutes(engine, {',
      "  outsideMounts: [{ path: '/api/legacy-orders', router: r, access: 'authed', reason: 'the old mobile app calls it' }],",
      '})',
    ].join('\n')
    // The package's pristine scaffold copy is not what runs: never listed twice.
    files['packages/plugin-orders/scaffold/apps/web/src/plugins/orders/server.ts'] =
      files['apps/web/src/plugins/orders/server.ts']
    // A test declaring one is a fixture.
    files['apps/web/src/hr/tests/x.test.ts'] =
      "x({ outsideMounts: [{ path: '/api/nope', router: r, access: 'public', reason: 'r' }] })"
    const found = unitFindings(repo(files))
    expect(fails(found)).toEqual([])
    expect(outsideWarns(found)).toEqual([
      'warn hr mounts the public route /api/payroll-vendor/webhook outside /api/hr: fixed in the payroll vendor console',
      'warn orders mounts the authed route /api/legacy-orders outside /api/orders: the old mobile app calls it',
    ])
  })
})
