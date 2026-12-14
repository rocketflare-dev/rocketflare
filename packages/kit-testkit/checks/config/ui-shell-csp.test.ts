import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WEB_ROOT } from '../../src/fixtures/source-files'

/**
 * Once a plugin declares `publicSites`, app navigations reach the Worker and `index.html` picks up
 * its `script-src 'self'`, so an inline script in the shell would silently stop running. A kit
 * check (the always tier): it fails in every app.
 */
describe('the UI shell is CSP-clean', () => {
  const html = readFileSync(path.join(WEB_ROOT, 'src/ui/index.html'), 'utf8')

  it('has no inline script', () => {
    const tags = html.match(/<script\b[^>]*>/g) ?? []
    expect(tags.length).toBeGreaterThan(0)
    for (const tag of tags) expect(tag).toMatch(/\bsrc=/)
  })

  it('loads no external script', () => {
    for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
      expect(tag).not.toMatch(/src=["'](https?:)?\/\//)
    }
  })
})
