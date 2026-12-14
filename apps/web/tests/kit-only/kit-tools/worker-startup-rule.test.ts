/**
 * `.claude/rules/kit/worker-startup.md` loads where server code is written: a domain's
 * (`apps/web/src/<domain>/server/`, `index.ts`, `public.ts`; `docs/CONCEPTS.md` §20), a plugin
 * scaffold's (`server.ts`, `api/`) and a plugin package's `src/`. A glob that stops matching
 * one of them fails nothing else: the rule just stops loading. UI files stay out of it.
 *
 * The paths are written out, not read from the tree, so the test holds in a copy whose examples
 * are gone; the rule is read from this checkout.
 *
 * Moved whole from kit-tools' package tests (`packages/kit-tools/tests/config/`): it reads this
 * checkout's rule file, so it is kit-only.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')

function ruleGlobs(): string[] {
  const text = readFileSync(path.join(REPO_ROOT, '.claude/rules/kit/worker-startup.md'), 'utf8')
  const front = text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
  return [...front.matchAll(/^\s+-\s+(\S+)\s*$/gm)].map(m => m[1] as string)
}

const loads = (file: string) => ruleGlobs().some(g => path.matchesGlob(file, g))

describe('the worker startup rule', () => {
  it.each([
    'apps/web/src/billing/server/routes.ts',
    'apps/web/src/billing/server/invoice-pdf.ts',
    'apps/web/src/billing/index.ts',
    'apps/web/src/billing/public.ts',
    'apps/web/src/plugins/crm/server.ts',
    'apps/web/src/plugins/crm/api/routes.ts',
    'packages/plugin-crm/src/server.ts',
    'packages/plugin-crm/src/jobs/sync.ts',
  ])('loads with %s', file => {
    expect(loads(file), ruleGlobs().join('\n')).toBe(true)
  })

  it.each([
    'apps/web/src/ui/pages/HomePage.tsx',
    'apps/web/src/billing/ui/pages/InvoicesPage.tsx',
    'apps/web/src/billing/ui/index.ts',
    'apps/web/src/plugins/crm/ui/pages/ContactsPage.tsx',
  ])('stays out of %s', file => {
    expect(loads(file), ruleGlobs().join('\n')).toBe(false)
  })
})
