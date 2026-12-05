/**
 * The replant's runtime-names carry: the names a logged-in person and a deployment already depend
 * on. 1.0 derives the server's from `src/brand.ts` `slug` (the jobs queue `<slug>-jobs`, the
 * API-key prefix `<snake>_`), which the plant's rename wrote, and the CLI's from one literal,
 * `NAMES` in `apps/cli/src/cli.ts`:
 *
 * | 0.x                                          | 1.0                                       |
 * |----------------------------------------------|-------------------------------------------|
 * | `apps/cli/src/config.ts` `ENV_PREFIX`        | `NAMES.envPrefix` (`<PREFIX>_API_KEY`, …) |
 * | `apps/cli/src/config.ts` `CONFIG_DIR_NAME`   | `NAMES.configDir` (`~/<dir>/config.json`) |
 * | `apps/cli/package.json` `bin` (its key)      | `NAMES.bin` and the same `bin` key        |
 * | `api/utils/core/hash.ts` `API_KEY_PREFIX`    | checked against `NAMES.apiKeyPrefix`      |
 *
 * So `<PREFIX>_API_KEY` and `<PREFIX>_URL` set in a shell or CI, and the config file a person's
 * `login` wrote, keep working. An API-key prefix the app changed by hand is an item (1.0 takes it
 * from the slug; keys already issued keep working, being checked by hash). Edits to those files
 * beyond the values are items with their diff. The kit's fixed names (span attributes, the
 * signed-state label, eval targets, the tooling switches) return to the kit's and need nothing
 * written. Kit repository only.
 */
import { formatJson } from '../../packages/kit-tools/src/repository/json-format.mjs'
import { setObjectStrings } from './carry-brand.mjs'
import {
  constInit,
  leftover,
  masked,
  parseTs,
  propsOf,
  sameText,
  stringOf,
  unifiedDiff,
  unwrap,
} from './carry-lib.mjs'

export const OLD_CONFIG = 'apps/cli/src/config.ts'
export const OLD_HASH = 'apps/web/src/api/utils/core/hash.ts'
export const CLI_PACKAGE = 'apps/cli/package.json'
export const CLI_TS = 'apps/cli/src/cli.ts'

/** `{ envPrefix, configDir, nodes }` from a 0.x CLI `config.ts`. */
export function cliConfigNames(text) {
  const program = parseTs(OLD_CONFIG, text)
  const env = unwrap(constInit(program, 'ENV_PREFIX'))
  const dir = unwrap(constInit(program, 'CONFIG_DIR_NAME'))
  return { envPrefix: stringOf(env), configDir: stringOf(dir), nodes: [env, dir] }
}

/** The first `bin` name of a package.json text (a string `bin` is the package's own name). */
export function binName(text) {
  const pkg = JSON.parse(text)
  if (typeof pkg.bin === 'string') return pkg.name?.replace(/^@[^/]+\//, '') ?? null
  return Object.keys(pkg.bin ?? {})[0] ?? null
}

/** `{ prefix, node }`: `API_KEY_PREFIX` of a 0.x `hash.ts`. */
function keyPrefix(text) {
  const node = unwrap(constInit(parseTs(OLD_HASH, text), 'API_KEY_PREFIX'))
  return { prefix: stringOf(node), node }
}

/**
 * The CLI's names carried, pure: `old`/`pin` the 0.x texts (`config`, `pkg`, `hash`), `now` the
 * 1.0 texts (`cli`, `pkg`). `{ files, names, leftovers }`.
 */
export function carryNames({ old, pin, now }) {
  const files = {}
  const leftovers = []
  const names = {}
  if (old.config) {
    const o = cliConfigNames(old.config)
    if (o.envPrefix !== undefined) names.envPrefix = o.envPrefix
    if (o.configDir !== undefined) names.configDir = o.configDir
    if (pin.config) {
      const p = cliConfigNames(pin.config)
      if (!sameText(masked(old.config, o.nodes), masked(pin.config, p.nodes))) {
        leftovers.push(
          leftover(
            'beyond:config',
            OLD_CONFIG,
            `${OLD_CONFIG}: edited beyond the CLI's names (carried); the rest is an item (1.0 has this code in kit-cli)`,
            unifiedDiff(pin.config, old.config, { from: 'the kit at the pin', to: 'the app' })
          )
        )
      }
    }
  }
  if (old.pkg) {
    const bin = binName(old.pkg)
    if (bin) names.bin = bin
  }
  if (now.cli && Object.keys(names).length) {
    const r = setObjectStrings(CLI_TS, now.cli, 'NAMES', names)
    if (r.changed) files[CLI_TS] = r.text
    for (const k of r.missing)
      leftovers.push(
        leftover(
          `missing:${k}`,
          CLI_TS,
          `${CLI_TS} \`NAMES.${k}\`: set it to ${JSON.stringify(names[k])} by hand`
        )
      )
  }
  if (names.bin && now.pkg) {
    const pkg = JSON.parse(now.pkg)
    const [key, target] = Object.entries(pkg.bin ?? {})[0] ?? []
    if (key !== undefined && key !== names.bin) {
      pkg.bin = { [names.bin]: target, ...Object.fromEntries(Object.entries(pkg.bin).slice(1)) }
      files[CLI_PACKAGE] = formatJson(pkg)
    }
  }
  if (old.hash && now.cli) {
    const o = keyPrefix(old.hash)
    const want = stringOf(
      propsOf(constInit(parseTs(CLI_TS, files[CLI_TS] ?? now.cli), 'NAMES')).apiKeyPrefix?.value
    )
    if (o.prefix !== undefined && want !== undefined && o.prefix !== want) {
      leftovers.push(
        leftover(
          'key-prefix',
          [OLD_HASH, CLI_TS],
          `the app's API keys start \`${o.prefix}\`; 1.0 issues \`${want}\` (from the slug). Issued keys keep working (checked by hash); decide whether new keys may change prefix, or patch kit-core's prefix`
        )
      )
    }
    if (pin.hash) {
      const p = keyPrefix(pin.hash)
      if (!sameText(masked(old.hash, [o.node]), masked(pin.hash, [p.node]))) {
        leftovers.push(
          leftover(
            'beyond:hash',
            OLD_HASH,
            `${OLD_HASH}: edited beyond the key prefix; 1.0 has it in kit-core`,
            unifiedDiff(pin.hash, old.hash, { from: 'the kit at the pin', to: 'the app' })
          )
        )
      }
    }
  }
  return { files, names, leftovers }
}

export const seam = {
  id: 'runtime-names',
  title: 'the runtime names: the CLI’s NAMES and bin, the API-key prefix checked',
  run(ctx) {
    const r = carryNames({
      old: { config: ctx.old(OLD_CONFIG), pkg: ctx.old(CLI_PACKAGE), hash: ctx.old(OLD_HASH) },
      pin: { config: ctx.pin(OLD_CONFIG), pkg: ctx.pin(CLI_PACKAGE), hash: ctx.pin(OLD_HASH) },
      now: { cli: ctx.now(CLI_TS), pkg: ctx.now(CLI_PACKAGE) },
    })
    const notes = [
      `the CLI: ${
        Object.entries(r.names)
          .map(([k, v]) => `${k} ${JSON.stringify(v)}`)
          .join(', ') || 'no names found in the app'
      }`,
      'span attributes, the signed-state label, the eval targets and the ROCKETFLARE_* tooling switches return to the kit’s names (nothing to write)',
    ]
    const writes = Object.entries(r.files).map(([path, text]) => ({ path, text }))
    const covers = ctx
      .carryIds('runtime-names')
      .filter(id => !r.leftovers.some(l => l.paths.includes(ctx.pathOfId(id))))
    return { writes, leftovers: r.leftovers, notes, covers }
  },
}
