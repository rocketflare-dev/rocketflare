/**
 * The replant release, and what `scripts/upgrade.mjs` tells a 0.x copy whose `kit:upgrade` reaches
 * it. A copy below the replant release never ports it: it replants (a fresh tree of the release in
 * its own repository, its own code, migrations and settings carried over).
 *
 * How a 0.x copy gets here. From 0.44.0 to 0.52.x, a copy's `kit:upgrade` hands every run to the
 * TARGET release's upgrader: it extracts `scripts/upgrade.mjs` and every file under `scripts/lib/`
 * from its mirror of the kit, writes them under the copy's `.upgrade/tool/<version>/`, and runs
 * `node scripts/upgrade.mjs <its flags> --to <ref> --no-fetch` with the copy's checkout in
 * `KIT_UPGRADE_ROOT` and `KIT_UPGRADE_DELEGATED=1`. It hands over only when the target's script
 * names `UPGRADE_ROOT_ENV`; otherwise it plans the jump itself. So the refuser keeps that path, that
 * identifier, and these three rules:
 *
 * - **Self-contained.** It imports only `node:` modules: the extraction carries nothing else.
 * - **No kit names in the text.** The copy translates every extracted file outside its own
 *   exclusion list through its rename map, and this file is not on any 0.x copy's list. A kit
 *   name here (the slug, the package scope, the provenance file's name) would reach the copy as
 *   its own app's name. The provenance file is found by its shape instead (`readProvenance`).
 * - **Every flag is accepted.** The flags are the copy's, forwarded unread: the refusal never
 *   depends on them, and an unknown one is not an error.
 *
 * `REPLANT_RELEASE` and `REPLANT_GUIDE` are also in kit-tools' upgrade library (the update check
 * and the release cutter read them there); `tests/kit-only/upgrade-replant.test.ts` holds the two
 * copies equal.
 *
 * A copy made from 1.0 carries this file and `scripts/upgrade.mjs` too, because its `kit:upgrade`
 * runs them until the upgrader for 1.x apps takes that script name: run there, they say the 0.x
 * upgrader is retired.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

/** The variable the copy's upgrader names its checkout in. Token-free, so no rename rewrites it. */
export const UPGRADE_ROOT_ENV = 'KIT_UPGRADE_ROOT'
/** Set on a handed-over run, so it never hands over again. */
export const UPGRADE_DELEGATED_ENV = 'KIT_UPGRADE_DELEGATED'

/** The release a copy replants onto rather than ports. */
export const REPLANT_RELEASE = '1.0.0'

/** Where a copy learns how to replant: the same text as kit-tools' `REPLANT_GUIDE`. */
export const REPLANT_GUIDE =
  '`/rf-replant` (not shipped yet; until it is, read §18 "Replant: how an existing copy crosses" ' +
  "in the kit's docs/plans/hybrid-kit-1-0.md)"

const VERSION = /^\d+\.\d+\.\d+$/

/** -1, 0 or 1, comparing two `X.Y.Z` versions. */
export function compareVersions(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1
  }
  return 0
}

/** The line a copy below the replant release is on: `0.x` for `1.0.0`. */
export function preReplantLine() {
  return `${Number(REPLANT_RELEASE.split('.')[0]) - 1}.x`
}

/** The newest `X.Y.Z` in `tags` below the replant release, or null. */
export function newestBeforeReplant(tags) {
  let best = null
  for (const t of tags ?? []) {
    if (!VERSION.test(t) || compareVersions(t, REPLANT_RELEASE) >= 0) continue
    if (best === null || compareVersions(t, best) > 0) best = t
  }
  return best
}

/**
 * The value of `--to` among the forwarded flags, or null. Nothing else is read: every flag a 0.x
 * upgrader accepts (`--apply`, `--dry-run`, `--force`, `--json`, `--from <ref>`, …) is accepted
 * and ignored, since none of them changes the answer.
 */
export function targetOf(argv) {
  let to = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--to' && i + 1 < argv.length) to = argv[++i]
    else if (a.startsWith('--to=')) to = a.slice('--to='.length)
  }
  return to
}

/** The names a provenance file may have: `.<name>.json` at a checkout's root. */
export const PROVENANCE_NAME = /^\.[a-z0-9-]+\.json$/

/**
 * The provenance file among `candidates` (`[{ name, text }]`, the `.<name>.json` files at a root),
 * found by its shape: the first in name order that parses to an object with a `kit` block and an
 * `app` key. `{ name, data, version, isKit }`, or null when none has that shape. The replant's
 * own tooling reads a copy's branch with it, so both find the same file.
 */
export function pickProvenance(candidates) {
  const sorted = [...candidates]
    .filter(c => PROVENANCE_NAME.test(c.name))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const { name, text } of sorted) {
    let data
    try {
      data = JSON.parse(text)
    } catch {
      continue
    }
    if (!data || typeof data !== 'object' || !data.kit || typeof data.kit !== 'object') continue
    if (!('app' in data)) continue
    const version = VERSION.test(data.kit.version ?? '') ? data.kit.version : null
    return { name, data, version, isKit: data.app === null }
  }
  return null
}

/**
 * The checkout's provenance file, `{ version, isKit }`, or null when there is none to read. Found
 * by its shape (a `.<name>.json` at the root with a `kit` block), never by its name: see the file
 * comment.
 */
export function readProvenance(root) {
  let names = []
  try {
    names = readdirSync(root).filter(f => PROVENANCE_NAME.test(f))
  } catch {
    return null
  }
  const candidates = []
  for (const name of names) {
    try {
      candidates.push({ name, text: readFileSync(path.join(root, name), 'utf8') })
    } catch {
      // unreadable: not the provenance file
    }
  }
  const found = pickProvenance(candidates)
  return found ? { version: found.version, isKit: found.isKit } : null
}

/** The release tags of the copy's kit mirror (`.upgrade/kit.git`), or [] when it has none. */
export function mirrorTags(root) {
  const mirror = path.join(root, '.upgrade', 'kit.git')
  if (!existsSync(mirror)) return []
  const r = spawnSync('git', ['--git-dir', mirror, 'tag', '--list'], { encoding: 'utf8' })
  if (r.status !== 0) return []
  return r.stdout.split('\n').filter(t => VERSION.test(t))
}

/**
 * What a copy is told when asked to cross the replant release, as lines: why, what to do instead,
 * and the newest release it can still port (`newestOld`, when newer than `from`). The wording is
 * 0.52.3's own refusal, so a copy hears the same thing from either side of the hand-over.
 */
export function replantRefusal({ from, to, newestOld = null }) {
  const line = preReplantLine()
  const lines = [
    `error: ${to} is reached by replanting, not by \`kit:upgrade\`. This copy is on ${from}, and no`,
    `kit release from ${REPLANT_RELEASE} on is ported into a ${line} copy.`,
    '',
    `Replant: ${REPLANT_GUIDE}.`,
  ]
  if (newestOld && VERSION.test(from) && compareVersions(newestOld, from) > 0) {
    lines.push(
      '',
      `The ${line} line's fixes meanwhile: \`pnpm kit:upgrade --to ${newestOld} --apply\`.`
    )
  }
  return lines
}

/**
 * The whole run: `{ code, lines }`, the lines for stderr. Always exit 1, and nothing is written.
 *
 * - a 0.x copy (or one whose version cannot be read): the replant refusal;
 * - a copy already on the replant release or later: the 0.x upgrader is retired;
 * - the kit's own checkout: there is nothing to upgrade.
 */
export function refuse({ argv = [], root }) {
  const provenance = readProvenance(root)
  if (provenance?.isKit) {
    return {
      code: 1,
      lines: [
        'error: this checkout IS the kit (its provenance file has no `app` block), so there is',
        'nothing to upgrade. `scripts/upgrade.mjs` is kept as the hand-over target of a 0.x',
        `copy's \`kit:upgrade\`: it refuses every jump to ${REPLANT_RELEASE} or later and names the`,
        `replant (${REPLANT_GUIDE}).`,
      ],
    }
  }
  const from = provenance?.version ?? null
  if (from && compareVersions(from, REPLANT_RELEASE) >= 0) {
    return {
      code: 1,
      lines: [
        `error: the ${preReplantLine()} upgrader is retired, and this copy is on ${from}. A copy on`,
        `${REPLANT_RELEASE} or later upgrades with the upgrader its own kit tools ship, never with`,
        `a ${preReplantLine()} copy's hand-over.`,
      ],
    }
  }
  return {
    code: 1,
    lines: replantRefusal({
      from: from ?? `the ${preReplantLine()} line`,
      to: targetOf(argv) ?? REPLANT_RELEASE,
      newestOld: newestBeforeReplant(mirrorTags(root)),
    }),
  }
}
