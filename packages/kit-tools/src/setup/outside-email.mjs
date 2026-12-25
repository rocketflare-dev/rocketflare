/**
 * What preflight says about `ALLOWED_EMAIL_DOMAINS` and the outside people of an app's public sites.
 * Text and files only: it runs before the app does, and names no plugin.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { domainPublicSites } from '../plugins/internal/units.mjs'
import { pluginSurfaces, readManifest } from '../repository/internal/manifest.mjs'
import { readDevVars } from './bootstrap-lib.mjs'

/**
 * What preflight warns about the people an app invites from outside: `ALLOWED_EMAIL_DOMAINS` covers
 * them too, so a public site's host that `PUBLIC_SITE_ANY_EMAIL_HOSTS` does not list refuses every
 * address of theirs. `sources` maps the file to change to the vars that hold there, `hostsVars` are
 * the keys that name public hosts. Asked only of an app that registers an external role. A warning,
 * never a failure: an app may mean to admit its own domains alone.
 */
export function externalEmailWarnings({ sources, hostsVars }) {
  const list = value =>
    (value ?? '')
      .split(',')
      .map(entry => entry.split('=')[0].trim().toLowerCase())
      .filter(Boolean)
  return Object.entries(sources).flatMap(([file, vars]) => {
    if (list(vars.ALLOWED_EMAIL_DOMAINS).length === 0) return []
    const open = list(vars.PUBLIC_SITE_ANY_EMAIL_HOSTS)
    const closed = [...new Set(hostsVars.flatMap(key => list(vars[key])))].filter(
      host => !open.includes(host)
    )
    if (closed.length === 0) return []
    return [
      `${file}: ALLOWED_EMAIL_DOMAINS refuses outside people on ${closed.join(' and ')}: nobody at another domain can be invited, register or sign in there. To let any address in on ${closed.length === 1 ? 'that host' : 'those hosts'}, and there alone, set PUBLIC_SITE_ANY_EMAIL_HOSTS=${[...open, ...closed].join(',')}`,
    ]
  })
}

/** Whether a source registers or offers a role for outside people (`external: true`). */
export const declaresExternalRole = text =>
  text
    .split('\n')
    .some(line => !/^\s*(?:\*|\/[/*])/.test(line) && /\bexternal:\s*true\b/.test(line))

/** The one-line string values of a toml's text, whatever table they are in: enough for `[vars]`. */
export function tomlStrings(text) {
  return Object.fromEntries(
    [...text.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(["'])(.*?)\2/gm)].map(m => [m[1], m[3]])
  )
}

/** {@link externalEmailWarnings} for the checkout at `root`: each toml, and `.dev.vars` over the first. */
export function checkoutEmailWarnings(root) {
  const text = rel =>
    existsSync(path.join(root, rel)) ? readFileSync(path.join(root, rel), 'utf8') : ''
  // Reading a domain's `publicSites` needs the parser an install brings.
  if (!existsSync(path.join(root, 'node_modules'))) return []
  if (!offersExternalRole(root)) return []
  const hostsVars = [
    ...pluginSurfaces(readManifest(root).manifest).map(
      surface => JSON.parse(text(surface.anchor) || '{}').publicSites?.hostsVar
    ),
    ...domainPublicSites(root).map(site => site.hostsVar),
  ].filter(Boolean)
  const [main, staging] = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']
  const deployed = tomlStrings(text(main))
  return externalEmailWarnings({
    sources: {
      'apps/web/.dev.vars': { ...deployed, ...readDevVars(text('apps/web/.dev.vars')) },
      [main]: deployed,
      [staging]: tomlStrings(text(staging)),
    },
    hostsVars,
  })
}

/** Whether the app, or a plugin installed in it, declares a role for outside people. */
function offersExternalRole(root) {
  const packages = path.join(root, 'packages')
  const dirs = readdirSync(packages)
    .filter(name => name === 'shared' || name.startsWith('plugin-'))
    .map(name => path.join(packages, name, 'src'))
    .filter(dir => existsSync(dir))
  return dirs.some(dir =>
    readdirSync(dir, { recursive: true })
      .filter(file => file.endsWith('.ts'))
      .some(file => declaresExternalRole(readFileSync(path.join(dir, file), 'utf8')))
  )
}
