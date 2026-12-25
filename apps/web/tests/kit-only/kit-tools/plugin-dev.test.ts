/**
 * The kit's own `apps/web/vite.config.ts` and `apps/web/package.json` take a plugin's dev wiring
 * from kit-tools' reader (`packages/kit-tools/src/plugins/plugin-dev.mjs`): claims about the kit's
 * scaffold, split from the package test `packages/kit-tools/tests/config/plugin-dev.test.ts`.
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(__dirname, '../../../../..')
/**
 * The kit's own committed copy of a file — never the working tree, where kit CI's `plugins` job
 * has installed a plugin (and, while its pin predates the dev block, written its legacy lines).
 */
const kitFile = (rel: string) =>
  execFileSync('git', ['show', `HEAD:${rel}`], { cwd: REPO_ROOT, encoding: 'utf8' })

describe('vite: aliases from the manifests', () => {
  it("the kit's vite.config.ts takes them from the reader, and proxies nothing", () => {
    const text = kitFile('apps/web/vite.config.ts')
    expect(text).toContain('...devAliases(plugins, { webDir })')
    expect(text).toContain('browserPlugins(plugins, { webDir }),')
    expect(text).toContain('cloudflare(workerPluginOptions({ webDir, command }))')
    expect(text).not.toMatch(/\bproxy\s*:/)
  })
})

describe('dev processes and build steps', () => {
  it('pnpm build ends with the plugin build steps, so the gate and deploy run them', () => {
    const scripts = JSON.parse(kitFile('apps/web/package.json')).scripts as Record<string, string>
    expect(scripts.build).toMatch(
      /^vite build && .*node \.\.\/\.\.\/packages\/kit-tools\/bin\/plugin-builds\.mjs/
    )
    // The upload goes through wrangler-deploy.mjs, which reads its startup figure.
    const upload =
      'node ../../packages/kit-tools/bin/wrangler-deploy.mjs -c dist/api/wrangler.json '
    expect(scripts.deploy?.startsWith(`pnpm build && ${upload}`)).toBe(true)
    expect(scripts['deploy:staging']?.startsWith(`pnpm build:staging && ${upload}`)).toBe(true)
  })
})
