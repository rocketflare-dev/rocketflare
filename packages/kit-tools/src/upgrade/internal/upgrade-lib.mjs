/**
 * The pure half of the 0.x upgrader (`scripts/upgrade.mjs` up to 0.52.3; from 1.0 that path is a
 * refuser over `scripts/lib/replant.mjs`): path classification against `.rocketflare.json`, the
 * diff translator, and the release-note parser, which the rename, `plugin`, the update check and
 * the release tooling still share. No I/O and nothing runs at import time, so
 * `packages/kit-tools/tests/config/upgrade-lib.test.ts` can drive it under vitest;
 * `upgrade-lib.d.mts` beside this file is the hand-written type surface (no `allowJs`).
 *
 * The problem this solves: an adopted copy of the kit has been renamed (`packages/kit-tools/bin/rename.mjs`
 * rewrote `@rocketflare/` to `@myapp/` in every file) and pruned (`docs/ADAPTING.md` §2 told the
 * adopter to delete the example agents, cubes and CLI commands). A raw kit diff therefore matches
 * nothing and, worse, would recreate what they deleted. So before anything is applied:
 *
 *   1. every file block of the diff is classified — the manifest says which surface a path belongs
 *      to, and a surface whose ANCHOR FILE is absent locally is dropped entirely;
 *   2. the surviving blocks are translated through the SAME token map the rename used, so the
 *      patch arrives already speaking the adopter's names.
 *
 * Two invariants make (2) safe and are asserted by the test:
 *
 *   - every replacement is single-line, so `@@ -a,b +c,d @@` line counts are untouched (columns
 *     move, lines do not). `deriveNames` refusing a newline in the display name is what holds it.
 *   - `index <sha>..<sha>` lines are STRIPPED. They name kit blobs that describe nothing once the
 *     content is translated, and their absence makes `git apply --3way` fail loudly rather than
 *     silently merge against the wrong preimage.
 */
import { addMissingTokens, tokenBlocks } from '../../design/brand.mjs'
import { applyReplacements, isExcluded } from '../../setup/internal/rename-lib.mjs'

// ---------------------------------------------------------------- globs

/**
 * `*` stops at a `/`, `**\/` spans directories, `**` spans anything. Deliberately tiny — the
 * manifest's globs are hand-written and this is the only thing that reads them.
 */
export function globToRegExp(glob) {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++
        if (glob[i + 1] === '/') {
          i++
          out += '(?:[^/]+/)*'
        } else out += '.*'
      } else out += '[^/]*'
    } else if (/[.+^${}()|[\]\\?]/.test(c)) out += `\\${c}`
    else out += c
  }
  return new RegExp(`^${out}$`)
}

/** True when `relPath` matches any glob in `globs`. */
export function matchesAny(relPath, globs) {
  return globs.some(g => globToRegExp(g).test(relPath))
}

/**
 * The `localEdits` entry (`.rocketflare.json`, written at the guard's asking —
 * `packages/kit-tools/bin/guard.mjs`) that explains why this copy differs from the kit at `relPath`, or
 * null. An entry's `path` may be a glob. The upgrade shows its reason beside every kit change to
 * the path, so the person deciding the hunk sees why the local line is what it is.
 */
export function localEditFor(manifest, relPath) {
  const entries = Array.isArray(manifest?.localEdits) ? manifest.localEdits : []
  const entry = entries.find(
    e => typeof e?.path === 'string' && (e.path === relPath || matchesAny(relPath, [e.path]))
  )
  return entry ? { kind: entry.kind ?? 'change', reason: String(entry.reason ?? '') } : null
}

// ---------------------------------------------------------------- manifest

/** `app === null` means this checkout IS the kit, not a copy of it. */
export function isKitManifest(manifest) {
  return manifest != null && manifest.app == null
}

// ---------------------------------------------------------------- kit-only tests

/**
 * The kit's OWN tests — the ones that are only true of the kit repository: its release notes and
 * version chain, the release and rename machinery, the maintainer hooks, the plugin CI the plugin
 * repositories call from here, and the manifest's kit-state invariants (`docs/CONCEPTS.md` §13).
 *
 * They live under one directory so that "never in a copy" is a path rule rather than a list of
 * files: `packages/kit-tools/bin/rename.mjs` deletes them before the first commit of a copy, `classifyPath` never
 * ports them, and `kit-manifest.test.ts` fails a copy that carries one. The manifest declares the
 * list (`kitOnly` in `.rocketflare.json`); this constant is the floor for a copy whose manifest
 * predates the key — `.rocketflare.json` is never ported, so an older copy's file never gains it.
 */
export const KIT_ONLY_PATHS = Object.freeze(['apps/web/tests/kit-only/**'])

/**
 * Kit tooling that a PORTED script imports, so it is ported too — verbatim, since the rename never
 * translates it — whatever the copy's own `neverPort` says. `rename-lib.mjs` is the token map the
 * rename runs once, but `upgrade.mjs`, `plugin.mjs` and `manifest.mjs` import it every day: kept on
 * a copy's `neverPort` (where every copy made before 0.44.0 has it, because `.rocketflare.json` is
 * never ported), a release whose `plugin.mjs` imported a new export from it crashed the first
 * `pnpm plugin upgrade` after the kit upgrade (#178). This list is that floor; the kit's own
 * manifest no longer names them.
 */
export const ALWAYS_PORTED_TOOLING = Object.freeze([
  'packages/kit-tools/src/setup/internal/rename-lib.mjs',
  'packages/kit-tools/src/setup/internal/rename-lib.d.mts',
])

/**
 * The variables `kit:upgrade` hands its run over with (#178). `pnpm kit:upgrade` runs the COPY's
 * `upgrade.mjs`, so a fix to the upgrader released inside the range it crosses never applied to
 * that crossing. Since 0.44.0 the copy's script extracts the TARGET release's `upgrade.mjs` and
 * `lib/` from the mirror and runs that instead, pointed back at this checkout by
 * `UPGRADE_ROOT_ENV`; `UPGRADE_DELEGATED_ENV` stops the handed-over run handing over again.
 * Token-free names, so no rename ever rewrites them.
 */
export const UPGRADE_ROOT_ENV = 'KIT_UPGRADE_ROOT'
export const UPGRADE_DELEGATED_ENV = 'KIT_UPGRADE_DELEGATED'

/** The tooling a hand-over extracts from the target release: the script and everything it imports. */
export const UPGRADER_FILES = Object.freeze({ script: 'scripts/upgrade.mjs', lib: 'scripts/lib' })

/**
 * Releases a copy must stop at on the way up: `{ below, at, why }` — a copy older than `below`
 * upgrades to `at` first, then on. Today one: below `HANDOVER_VERSION` a copy plans with its own
 * upgrader (no 3-way merge, an older name map that rewrote kit-website links such as the plugin
 * catalogue's into the app's domain, the vendored plugin skipped). Read by the upgrader (it refuses
 * the jump), the SessionStart update check and `/rf-upgrade`, so a copy hears it before it plans.
 * Declared after the constants it names, as a function, so the module's order cannot break it.
 */
export function upgradeStops() {
  return [
    {
      below: HANDOVER_VERSION,
      at: HANDOVER_STOP,
      why:
        'older upgraders plan the whole jump themselves (no 3-way merge, an older name map, the ' +
        `vendored plugin skipped); from ${HANDOVER_STOP} on, the target release's upgrader plans it`,
    },
  ]
}

/**
 * The first stop (`upgradeStops`) between `from` and `to`, or null. A null `to` (an untagged
 * ref) is past every stop; an unknown `from` is never stopped.
 */
export function stopBefore(from, to, stops = upgradeStops()) {
  if (!from || !/^\d+\.\d+\.\d+$/.test(from)) return null
  for (const s of stops) {
    if (compareVersions(from, s.below) >= 0) continue
    if (to && /^\d+\.\d+\.\d+$/.test(to) && compareVersions(to, s.at) <= 0) continue
    return s
  }
  return null
}

// ---------------------------------------------------------------- the replant release

/**
 * The release a copy does not port: it REPLANTS onto it instead (a fresh tree of that release in
 * the same repository, the app's own code, migrations and settings carried over). Recorded in two
 * places that are held together: here, for the tools that know only version numbers (the
 * upgrader, before it reads anything; the SessionStart update check, which reads only tags), and
 * as `replant: true` in that release's porting note, written by `pnpm kit:release` from a fragment
 * that carries it. The note's field is what exempts that release, and only it, from the app-step
 * rule ({@link breakingWithoutAppStep}): a copy never ports its notes, so there is no app to give
 * a step to. `release.mjs` refuses the field on any other version, and `noteProblems` on any
 * other note.
 */
export const REPLANT_RELEASE = '1.0.0'

/**
 * Where a copy learns how to replant — THE one place to update when the replant skill ships
 * (today `/rf-replant` is only the plan's name for it). Every refusal, the update check and the
 * notice that opens the replant release's note read it.
 */
export const REPLANT_GUIDE =
  '`/rf-replant` (not shipped yet; until it is, read §18 "Replant: how an existing copy crosses" ' +
  "in the kit's docs/plans/hybrid-kit-1-0.md)"

/** The line a copy below the replant release is on: `0.x` for `1.0.0`. */
export function preReplantLine() {
  return `${Number(REPLANT_RELEASE.split('.')[0]) - 1}.x`
}

/**
 * Is `from → to` a crossing of the replant release — from below it to it or past it? Either side
 * not a plain `X.Y.Z` is no crossing: the caller resolves a branch or a commit to its version.
 */
export function crossesReplant(from, to) {
  const plain = v => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)
  if (!plain(from) || !plain(to)) return false
  return compareVersions(from, REPLANT_RELEASE) < 0 && compareVersions(to, REPLANT_RELEASE) >= 0
}

/** The newest `X.Y.Z` in `tags` below the replant release — where a pre-replant copy's fixes are. */
export function newestBeforeReplant(tags) {
  let best = null
  for (const t of tags ?? []) {
    if (!/^\d+\.\d+\.\d+$/.test(t) || compareVersions(t, REPLANT_RELEASE) >= 0) continue
    if (best === null || compareVersions(t, best) > 0) best = t
  }
  return best
}

/** Does this porting note (or fragment) say `replant: true`? */
export function isReplantNote(text) {
  return parseNote(text ?? '')?.data?.replant === true
}

/**
 * The paragraph that opens the replant release's note, in plain words. It is also that release's
 * CHANGELOG entry (the release lifts the first paragraph), which is the one line an older copy's
 * update check shows about it.
 */
export function replantNotice(version = REPLANT_RELEASE) {
  const line = preReplantLine()
  return (
    `**An app on kit ${line} does not port ${version}: it replants.** ` +
    `\`pnpm kit:upgrade\` refuses to cross to ${version}, and these notes are not steps for it: ` +
    `the app moves onto a fresh ${version} tree in its own repository, carrying its own code, ` +
    `migrations and settings over, guided by ${REPLANT_GUIDE}. Until it replants it stays on the ` +
    `${line} line and takes its fixes as before (\`pnpm kit:upgrade --to <the newest ${line} ` +
    'release>`).'
  )
}

/**
 * What the upgrader says when asked to cross the replant release, as lines: why, what to do
 * instead, and the newest release this copy CAN port (`newestOld`, when newer than `from`).
 */
export function replantRefusal({ from, to, newestOld = null }) {
  const line = preReplantLine()
  const lines = [
    `error: ${to} is reached by replanting, not by \`kit:upgrade\`. This copy is on ${from}, and no`,
    `kit release from ${REPLANT_RELEASE} on is ported into a ${line} copy.`,
    '',
    `Replant: ${REPLANT_GUIDE}.`,
  ]
  if (newestOld && compareVersions(newestOld, from) > 0) {
    lines.push(
      '',
      `The ${line} line's fixes meanwhile: \`pnpm kit:upgrade --to ${newestOld} --apply\`.`
    )
  }
  return lines
}

/** Top-level `.rocketflare.json` keys a stamp adds when a copy has never had them. */
export const MANIFEST_DEFAULT_KEYS = Object.freeze(['$guard', 'guard', '$localEdits', 'localEdits'])

/**
 * The `MANIFEST_DEFAULT_KEYS` the target release's manifest carries and this copy's lacks, with
 * the target's values (`localEdits` always empty: a copy's reasons are its own). The manifest is
 * never ported, so a copy made before a key existed would otherwise never get it.
 */
export function manifestDefaults(local, target) {
  const out = {}
  if (!local || !target) return out
  for (const k of MANIFEST_DEFAULT_KEYS) {
    if (k in local || !(k in target)) continue
    out[k] = k === 'localEdits' ? [] : structuredClone(target[k])
  }
  return out
}

/**
 * The removal recipes (`remove`, read by `pnpm examples`) of this copy's example surfaces, as the
 * target release writes them: `{ id: remove }` for each `kind: "example"` surface both manifests
 * carry whose recipe differs. A recipe names lines in the KIT's files, so it is the target's, always
 * — the copy's files are the target's once the upgrade lands, and the manifest is never ported, so
 * without this a copy made before a recipe existed (or changed) would remove with a stale one.
 */
export function exampleRecipes(local, target) {
  const out = {}
  const theirs = new Map((target?.surfaces ?? []).map(s => [s.id, s]))
  for (const s of local?.surfaces ?? []) {
    const t = theirs.get(s.id)
    if (s.kind !== 'example' || t?.kind !== 'example' || t.remove === undefined) continue
    if (JSON.stringify(s.remove) !== JSON.stringify(t.remove)) out[s.id] = structuredClone(t.remove)
  }
  return out
}

/**
 * Whether to run the target release's upgrader in place of this one: `same` (the bytes match, so
 * nothing to gain), `delegate` (it differs and reads `UPGRADE_ROOT_ENV`), or `too-old` (it
 * differs but predates the hand-over, so it would act on its own directory — run this one, and
 * say that fixes in between do not apply). `null` target text = not readable = `same`.
 * @param {{ local: string, target: string | null }} scripts
 */
export function upgraderHandoff({ local, target }) {
  if (target === null || target === local) return 'same'
  // The script names the constant, never its value: that identifier is what marks one that
  // reads the hand-over.
  return /\bUPGRADE_ROOT_ENV\b/.test(target) ? 'delegate' : 'too-old'
}

/**
 * The first release whose upgrader hands the run over (`UPGRADE_ROOT_ENV`). A copy below it plans
 * every jump with its OWN old upgrader — no 3-way merge, the old name map, the vendored plugin
 * skipped — and no code from the target release ever runs there, so the target can only TELL it,
 * through the porting note the old upgrader copies into its plan (`docs/CONCEPTS.md` §13).
 * `HANDOVER_STOP` is the release such a copy is told to stop at first.
 */
export const HANDOVER_VERSION = '0.44.0'
export const HANDOVER_STOP = '0.44.1'

/**
 * True when an upgrader script cannot hand a run over — it predates `HANDOVER_VERSION`. Read over
 * the COPY's `scripts/upgrade.mjs` after an apply: a patch to it that rejected leaves the copy on
 * an upgrader that will plan every later jump itself, so the run says so instead of staying quiet.
 */
export function upgraderLeftBehind(scriptText) {
  return typeof scriptText === 'string' && !/\bUPGRADE_ROOT_ENV\b/.test(scriptText)
}

/** The vitest project (`apps/web/vitest.config.ts`) that runs them — kit only, like its files. */
export const KIT_ONLY_PROJECT = 'kit-only'

/** Every kit-only glob: the floor, the manifest's own list, and any extra (the target kit's). */
export function kitOnlyGlobs(manifest, extra = []) {
  const declared = Array.isArray(manifest?.kitOnly) ? manifest.kitOnly : []
  return [...new Set([...KIT_ONLY_PATHS, ...declared, ...(extra ?? [])])]
}

/**
 * Does a shell command name a kit-only file? Each whitespace-separated word, unquoted and with a
 * `$CLAUDE_PROJECT_DIR/` or `./` prefix dropped, is tested against the globs — so
 * `node scripts/release.mjs` and `node "$CLAUDE_PROJECT_DIR/scripts/changelog-nudge.mjs"` both
 * match `scripts/release.mjs`-style entries, and `packages/kit-tools/bin/release-check.mjs` does not.
 */
export function commandNamesKitOnly(command, globs) {
  if (typeof command !== 'string' || !globs?.length) return false
  return command
    .split(/\s+/)
    .map(word =>
      word.replace(/^["']+|["';&|]+$/g, '').replace(/^(\$\{?CLAUDE_PROJECT_DIR\}?\/|\.\/)/, '')
    )
    .some(word => word && matchesAny(word, globs))
}

/**
 * A package.json with the kit-only wiring removed: every `--project kit-only` dropped from a
 * script, a script that exists only to run it (`test:kit-only`) removed, and a script whose
 * command names a kit-only file (`kit:release` → `scripts/release.mjs`, given `globs`) removed.
 * Text in, text out, formatting kept; `removed` and `edited` name the scripts it touched so the
 * caller can say so.
 */
export function stripKitOnlyWiring(packageJsonText, globs = []) {
  const pkg = JSON.parse(packageJsonText)
  const scripts = pkg.scripts ?? {}
  const flag = new RegExp(`\\s+--project[ =]${KIT_ONLY_PROJECT}(?![\\w-])`, 'g')
  const removed = []
  const edited = []
  for (const [name, command] of Object.entries(scripts)) {
    if (typeof command !== 'string') continue
    if (name.endsWith(`:${KIT_ONLY_PROJECT}`) || commandNamesKitOnly(command, globs)) {
      delete scripts[name]
      removed.push(name)
      continue
    }
    const next = command.replace(flag, '')
    if (next !== command) {
      scripts[name] = next
      edited.push(name)
    }
  }
  if (removed.length === 0 && edited.length === 0) return { text: packageJsonText, removed, edited }
  const indent = packageJsonText.match(/^[ \t]+(?=")/m)?.[0] ?? '  '
  return { text: `${JSON.stringify(pkg, null, indent)}\n`, removed, edited }
}

/**
 * `.claude/settings.json` with every hook whose command names a kit-only file removed — the
 * maintainer nudges (`changelog-nudge.mjs`, `release-site-nudge.mjs`) a copy has no use for and
 * would otherwise spawn on every Bash call. A matcher group left with no hooks goes, and so does
 * an event left with no groups. `removed` lists the commands dropped.
 */
export function stripKitOnlyHooks(settingsText, globs) {
  const settings = JSON.parse(settingsText)
  const removed = []
  const events = settings.hooks ?? {}
  for (const [event, groups] of Object.entries(events)) {
    if (!Array.isArray(groups)) continue
    const kept = []
    for (const group of groups) {
      const hooks = Array.isArray(group?.hooks) ? group.hooks : []
      const keep = hooks.filter(h => {
        const drop = commandNamesKitOnly(h?.command, globs)
        if (drop) removed.push(h.command)
        return !drop
      })
      if (keep.length > 0 || hooks.length === 0) kept.push({ ...group, hooks: keep })
    }
    if (kept.length > 0) events[event] = kept
    else delete events[event]
  }
  if (removed.length === 0) return { text: settingsText, removed }
  const indent = settingsText.match(/^[ \t]+(?=")/m)?.[0] ?? '  '
  return { text: `${JSON.stringify(settings, null, indent)}\n`, removed }
}

/**
 * Every surface whose anchor file is missing from `presentPaths`. These are the parts the adopter
 * deleted on purpose; nothing belonging to them may ever be recreated.
 */
export function absentSurfaces(manifest, presentPaths) {
  const present = new Set(presentPaths)
  return manifest.surfaces.filter(s => !present.has(s.anchor)).map(s => s.id)
}

/**
 * Is a checkout something that can be deployed at all?
 *
 * The kit's own repository has no Cloudflare or Neon resources — its tomls keep `<PLACEHOLDER>`
 * ids on purpose, so that a COPY cannot deploy without provisioning first. Running the deploy jobs
 * there fails every time the kit is tagged, which is noise; and a permanently red deploy is one
 * nobody reads, so a genuine failure would hide in it.
 *
 * Not deployable only when BOTH hold: this is the kit (`app === null`) AND it is unprovisioned (a
 * placeholder remains in a toml). Every other case deploys, because the cost of a false "skip" is
 * somebody's production release quietly not happening:
 *
 *   - no manifest at all → deploy (an unknown state is not a licence to skip)
 *   - an `app` block → somebody's product → deploy whatever the tomls say, and let the parity
 *     check fail loudly if they never provisioned
 *   - the kit with provisioned tomls → somebody pointed a kit-shaped repo at real resources → deploy
 *
 * `tomls` is `{ path: text }`, so this stays pure.
 */
export function isDeployable(manifest, tomls) {
  if (manifest == null)
    return { deployable: true, reason: 'no .rocketflare.json — treating this as an app' }
  if (!isKitManifest(manifest)) return { deployable: true, reason: 'this is an app, not the kit' }
  const unprovisioned = Object.entries(tomls)
    .filter(([, text]) => PLACEHOLDER_RE.test(text))
    .map(([file]) => file)
  if (unprovisioned.length === 0) return { deployable: true, reason: 'the kit, but provisioned' }
  return {
    deployable: false,
    reason: `the kit itself, with placeholders still in ${unprovisioned.join(' and ')} — there is nothing provisioned to deploy`,
  }
}

/** The shape `packages/kit-tools/src/provision/internal/patch-toml.ts` fills in: `<KV_FOO_ID>`. */
export const PLACEHOLDER_RE = /<[A-Z0-9_]+>/

// ---------------------------------------------------------------- classification

/** The closed set of classes a path can take. */
export const CLASSES = Object.freeze([
  'added',
  'added-collides',
  'modified',
  'deleted',
  'skipped-surface-absent',
  'skipped-plugin-owned',
  'skipped-locally-deleted',
  'skipped-kit-only',
  'skipped-app-owned',
  'migration-derived',
  'manual-toml',
  'manual-env',
  'manual',
  'binary',
  'verbatim',
  'replaced',
  'guidance-split',
])

/**
 * The app's unit lists — which of its own domains exist (docs/CONCEPTS.md §20). The app writes
 * them and the kit never does: a kit change to one is skipped, and an upgrade only CREATES one,
 * empty, where a copy older than domains has none (the core it ports imports all five). The kit's
 * own copies list its example domains, which an existing app never receives.
 */
export const APP_OWNED_PATHS = Object.freeze([
  'apps/web/src/app.ts',
  'apps/web/src/app-ui.ts',
  'apps/web/src/app-schema.ts',
  'packages/shared/src/app.ts',
  'apps/cli/src/app.ts',
])

const APP_LIST_HEADER = (half, more = '') =>
  `/**\n * The app's own domains, ${half} — ONE line per domain, written by hand (docs/CONCEPTS.md §20).` +
  `\n * App-owned: \`kit:upgrade\` created this file empty and never writes to it again.${more}\n */\n`

/** What an upgrade writes for each missing app list. Names-free, so it needs no translation. */
export const EMPTY_APP_LISTS = Object.freeze({
  'apps/web/src/app.ts':
    APP_LIST_HEADER('server half', "\n *\n *     import { expenses } from './expenses'") +
    "import type { AnyServerDomain } from './plugins/types'\n\n" +
    'export const APP_DOMAINS = [] as const satisfies readonly AnyServerDomain[]\n',
  'apps/web/src/app-ui.ts':
    APP_LIST_HEADER('UI half') +
    "import type { AnyUiDomain } from './plugins/types'\n\n" +
    'export const APP_DOMAIN_UIS = [] as const satisfies readonly AnyUiDomain[]\n',
  'apps/web/src/app-schema.ts': `${APP_LIST_HEADER('tables', "\n *\n *     export * from './expenses/db/schema'")}export {}\n`,
  'packages/shared/src/app.ts':
    APP_LIST_HEADER('shared half') +
    "import type { SharedDomain } from './plugins/types'\n\n" +
    'export const SHARED_DOMAINS = [] as const satisfies readonly SharedDomain[]\n\n' +
    '/** The list widened for iteration; `SHARED_DOMAINS` is for type derivation. */\n' +
    'export const sharedDomains: readonly SharedDomain[] = SHARED_DOMAINS\n',
  'apps/cli/src/app.ts':
    APP_LIST_HEADER('CLI half') +
    "import type { AnyCliPlugin } from './plugins/types'\n\n" +
    'export const APP_COMMANDS = [] as const satisfies readonly AnyCliPlugin[]\n',
})

/** The app lists a copy is missing, `{ path, text }` each — what an upgrade creates. */
export function missingAppLists(exists) {
  return APP_OWNED_PATHS.filter(p => !exists(p)).map(p => ({ path: p, text: EMPTY_APP_LISTS[p] }))
}

/**
 * The `kind: "example"` surfaces the target release ADDS: in the target's manifest, not in the
 * kit's manifest at the release this copy upgrades from (`baseManifest`), and not in this copy's.
 * An example teaches by being in a FRESH copy; an existing app gets the note, never the files:
 * each is classified absent for the run and recorded, absent, in the copy's manifest at the stamp,
 * so every later upgrade skips it too.
 *
 * The base decides "new" because the copy's own list cannot: an entry the copy DELETED (its files
 * gone, then the entry, so its own checks report nothing absent) is missing there exactly like one
 * the release adds. The base kit had the deleted one, so it stays deleted. With no readable base,
 * every example the copy lacks is arriving, as before the base was read.
 */
export function arrivingExamples(localManifest, targetManifest, baseManifest = null) {
  const known = new Set((localManifest?.surfaces ?? []).map(s => s.id))
  for (const s of baseManifest?.surfaces ?? []) known.add(s.id)
  return (targetManifest?.surfaces ?? []).filter(s => s.kind === 'example' && !known.has(s.id))
}

/**
 * The `manual` globs the kit itself stopped declaring between `from` and the target release: listed
 * in the `from` kit's manifest, gone from the target's. `.rocketflare.json` is never ported, so a
 * copy's own list still names them; a file the kit deleted along with its entry must classify as
 * the deletion it is, not as a manual diff left for someone to notice. A glob the copy added
 * itself is never in the `from` kit's list, so it is kept. Either manifest unreadable = none.
 */
export function retiredManual(fromManifest, targetManifest) {
  if (!Array.isArray(fromManifest?.manual) || !Array.isArray(targetManifest?.manual)) return []
  const kept = new Set(targetManifest.manual)
  return fromManifest.manual.filter(g => !kept.has(g))
}

const TOML_PATHS = ['apps/web/wrangler.toml', 'apps/web/wrangler.staging.toml']
const ENV_PATHS = ['apps/web/.dev.vars.example', 'apps/web/.env.test']

/**
 * What should happen to one path of a kit diff in this adopted tree.
 *
 * `change` is what the kit did (`added` | `modified` | `deleted` | `binary`); `existsLocally` is
 * whether the adopter still has the file. Order matters: a surface the adopter deleted wins over
 * everything, because recreating it is the one outcome that breaks their app.
 *
 * `translate` says whether the file BODY goes through the token map. Paths always do.
 */
export function classifyPath(relPath, ctx) {
  const {
    manifest,
    absent = [],
    existsLocally = false,
    change = 'modified',
    includeKitTooling = false,
    kitOnly = [],
    guidance = null,
    has = () => false,
  } = ctx
  // The kit's own tests are never in a copy, whatever the kit did to them — added, changed or
  // deleted, there is nothing here for an app to take. First, so no later rule (not even
  // `--include-kit-tooling`) can port one. `kitOnly` in the context is the TARGET kit's list, so a
  // path a later release declares is honoured by a copy whose own manifest has never heard of it.
  if (matchesAny(relPath, kitOnlyGlobs(manifest, kitOnly))) {
    return {
      class: 'skipped-kit-only',
      translate: false,
      reason:
        "kit-only — the kit's own test, workflow or maintainer script; a copy never carries it",
    }
  }
  // The app's own lists of its domains: the kit's edits to them are its examples' lines.
  if (APP_OWNED_PATHS.includes(relPath)) {
    return {
      class: 'skipped-app-owned',
      translate: false,
      reason: "app-owned — the app's list of its own domains; the kit never writes it",
    }
  }
  const surface = manifest.surfaces.find(s => matchesAny(relPath, s.paths))

  if (surface && absent.includes(surface.id)) {
    return {
      class: 'skipped-surface-absent',
      translate: false,
      reason: `surface ${surface.id} is not in this app`,
      surface: surface.id,
    }
  }
  // A plugin (D31) owns its own files and its own release chain: `pnpm plugin upgrade <id>` ports
  // them from the plugin's repository. A KIT diff must never touch those bytes — the kit does not
  // know what version of the plugin is installed, and the two histories would fight. This sits
  // second, right after "the adopter deleted it", because both are about not writing where the kit
  // has no say.
  //
  // A VENDORED plugin is the exception (`isVendored`: the kit's own repository, no subdirectory —
  // `example-feature`): it has no release chain of its own, so `pnpm plugin upgrade` refuses it and
  // points here. Skipping it here too left it stranded on the version the copy was made from, the
  // reference plugin teaching an API the kit had since replaced. Its files are the kit's, so they
  // fall through and are classified, translated and applied exactly like core.
  if (surface && surface.kind === 'plugin' && !isVendored(surface.source, manifest.kit?.repo)) {
    return {
      class: 'skipped-plugin-owned',
      translate: false,
      reason: `plugin ${surface.id} owns this file — use \`pnpm plugin upgrade ${surface.id}\``,
      surface: surface.id,
    }
  }
  if (relPath.startsWith('apps/web/migrations/')) {
    return {
      class: 'migration-derived',
      translate: false,
      reason: 'port the schema and run `pnpm db:generate`; never copy a migration',
    }
  }
  if (TOML_PATHS.includes(relPath)) {
    return {
      class: 'manual-toml',
      translate: false,
      reason: 'carries your Hyperdrive/KV ids and routes',
    }
  }
  if (ENV_PATHS.includes(relPath)) {
    return { class: 'manual-env', translate: false, reason: 'carries your local database naming' }
  }
  if (matchesAny(relPath, manifest.neverPort) && !ALWAYS_PORTED_TOOLING.includes(relPath)) {
    if (includeKitTooling && isExcluded(relPath)) {
      return {
        class: 'verbatim',
        translate: false,
        reason: 'kit tooling, ported untranslated on request',
      }
    }
    return {
      class: 'skipped-kit-only',
      translate: false,
      reason: 'belongs to the kit, not to your app',
    }
  }
  // A file the RENAME refuses to touch is untranslated in this tree, so its body must stay in the
  // kit's names here too — translating it would guarantee a conflict against its own context. The
  // release notes under `docs/upgrades/` are the case that matters: an app accumulates them as a
  // record of what it has absorbed, still describing the kit.
  const translate = !isExcluded(relPath)
  if (matchesAny(relPath, manifest.manual)) {
    return {
      class: 'manual',
      translate,
      reason: 'yours to decide — read the diff, apply what you want',
    }
  }
  // Agent guidance has one owner per file (`guidance`, the TARGET release's lists; docs/CONCEPTS.md
  // §13). The app's is never written once it exists; the kit's is replaced whole, never patched —
  // `scripts/upgrade.mjs` moves the copy's own text out of it first (`lib/guidance-split.mjs`).
  if (guidance && change !== 'binary') {
    const dir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '.'
    if (matchesAny(relPath, guidance.app ?? [])) {
      if (existsLocally || change === 'deleted') {
        return {
          class: 'skipped-app-owned',
          translate: false,
          reason: "app-owned guidance — the app's own file; the kit never changes it",
        }
      }
      // A stub the app lacks: created in a directory the copy has (or the kit adds in this hop,
      // which `has` answers too), never in one the copy removed.
      if (change === 'added' && (dir === '.' || has(dir))) {
        return { class: 'added', translate, reason: "the app's guidance stub, created once" }
      }
      return {
        class: 'skipped-locally-deleted',
        translate: false,
        reason: `you deleted ${dir}/ (or this file); the app's guidance stub is not recreated`,
      }
    } else if (matchesAny(relPath, guidance.kit ?? []) && change !== 'deleted') {
      // A `KIT.md` loads only through the import in the `CLAUDE.md` beside it: none, no file.
      const sibling = /(^|\/)KIT\.md$/.test(relPath)
        ? relPath.replace(/KIT\.md$/, 'CLAUDE.md')
        : null
      if (sibling && !existsLocally && !has(sibling)) {
        return {
          class: 'skipped-locally-deleted',
          translate: false,
          reason: `you deleted ${sibling}, which would import it`,
        }
      }
      if (existsLocally || change === 'added' || sibling) {
        return {
          class: 'replaced',
          translate,
          reason:
            "kit-owned guidance — replaced whole; this copy's own text moves to the app's file",
        }
      }
    }
  }
  if (change === 'binary') {
    return { class: 'binary', translate: false, reason: 'binary — copy it by hand if you want it' }
  }
  if (change === 'added') {
    return existsLocally
      ? { class: 'added-collides', translate, reason: 'the kit added a file you already have' }
      : { class: 'added', translate, reason: '' }
  }
  if (change === 'deleted') {
    return {
      class: 'deleted',
      translate: false,
      reason: 'the kit removed it; you may have built on it',
    }
  }
  if (!existsLocally) {
    return { class: 'skipped-locally-deleted', translate: false, reason: 'you deleted this file' }
  }
  return { class: 'modified', translate, reason: '' }
}

// ---------------------------------------------------------------- diff surgery

const INDEX_LINE = /^index [0-9a-f]+\.\.[0-9a-f]+( \d{6})?$/
const BINARY_MARK = /^GIT binary patch$/

/**
 * Split a `git diff` into one block per file. The block keeps its own raw text; paths come from
 * the caller (a `-z --name-status` pass), never from a regex over the `diff --git` line, because a
 * path containing a space makes that line ambiguous.
 */
export function splitDiff(patchText) {
  if (patchText.trim() === '') return []
  const lines = patchText.split('\n')
  const blocks = []
  let current = null
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (current) blocks.push(current)
      current = { header: line, lines: [line] }
      continue
    }
    if (current) current.lines.push(line)
  }
  if (current) blocks.push(current)
  return blocks.map(b => ({ header: b.header, raw: `${b.lines.join('\n').replace(/\n+$/, '')}\n` }))
}

/**
 * A `*.rej` without the hunks the copy already has: a hunk that only REMOVES lines, none of which
 * is still in `fileText`, removes text this copy never took (it rejected the release that added
 * it, or deleted it by hand) — rejecting it again only asks a person to delete nothing. Blank
 * removed lines are not evidence either way. `{ text, dropped }`: `text` is the reject left (its
 * header line and the hunks kept), null when no hunk is left.
 */
export function dropAppliedRemovals(rejText, fileText) {
  const lines = rejText.split('\n')
  const header = []
  const hunks = []
  for (const line of lines) {
    if (line.startsWith('@@')) hunks.push([line])
    else if (hunks.length > 0) hunks.at(-1).push(line)
    else header.push(line)
  }
  const present = new Set(fileText.split('\n').map(l => l.trim()))
  const applied = hunk => {
    const body = hunk.slice(1)
    if (body.some(l => l.startsWith('+'))) return false
    const removed = body.filter(l => l.startsWith('-')).map(l => l.slice(1).trim())
    const evidence = removed.filter(l => l !== '')
    return evidence.length > 0 && evidence.every(l => !present.has(l))
  }
  const kept = hunks.filter(h => !applied(h))
  const dropped = hunks.length - kept.length
  if (kept.length === 0) return { text: null, dropped }
  if (dropped === 0) return { text: rejText, dropped }
  return { text: `${[...header, ...kept.flat()].join('\n').replace(/\n*$/, '')}\n`, dropped }
}

/** Thrown when a diff carries bytes a text substitution must not touch. */
export class BinaryPatchError extends Error {
  constructor(header) {
    super(`refusing to translate a binary patch block: ${header}`)
    this.name = 'BinaryPatchError'
  }
}

/**
 * Translate one file block into the adopter's names.
 *
 * Path lines (`diff --git`, `---`, `+++`, `rename from/to`, `copy from/to`) are always translated;
 * the body only when `translate` is true. Mode lines are left verbatim — that is what preserves
 * the `120000` symlink the kit ships. `index` lines are dropped. `names` null — the kit itself,
 * which has no app to translate into (`pnpm plugin upgrade` in the kit repository) — translates
 * nothing at all, path lines included.
 */
export function translateBlock(block, names, { translate = true } = {}) {
  const lines = block.raw.split('\n')
  const out = []
  const sub = s => (names ? applyReplacements(s, names).text : s)
  let inBody = false
  for (const line of lines) {
    if (BINARY_MARK.test(line)) throw new BinaryPatchError(block.header)
    if (INDEX_LINE.test(line)) continue
    if (line.startsWith('@@')) {
      inBody = true
      // Only the trailing section hint may carry a token; the counts are column-invariant.
      const m = line.match(/^(@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)(.*)$/)
      out.push(m ? m[1] + (translate ? sub(m[2]) : m[2]) : line)
      continue
    }
    if (!inBody) {
      if (
        line.startsWith('diff --git ') ||
        line.startsWith('--- ') ||
        line.startsWith('+++ ') ||
        line.startsWith('rename from ') ||
        line.startsWith('rename to ') ||
        line.startsWith('copy from ') ||
        line.startsWith('copy to ')
      ) {
        out.push(sub(line))
        continue
      }
      out.push(line) // mode lines, similarity index, "new file mode", …
      continue
    }
    out.push(translate ? sub(line) : line)
  }
  return `${out.join('\n').replace(/\n+$/, '')}\n`
}

/** Line count of a patch block, the invariant the hunk headers depend on. */
export function countLines(text) {
  return text.split('\n').length
}

/**
 * The block with its `index` lines removed — the correct left-hand side of the line-count
 * invariant, since `translateBlock` drops them. Translation must not change the count of
 * ANYTHING else, or a `@@` header no longer describes its hunk.
 */
export function stripIndexLines(text) {
  return text
    .split('\n')
    .filter(l => !INDEX_LINE.test(l))
    .join('\n')
}

/**
 * Translate a whole diff, dropping the blocks whose classification says they must not be applied.
 * `decide(header) → { path, class, translate }` is supplied by the caller, which knows the paths.
 */
export function translatePatch(patchText, names, decide) {
  const kept = []
  const skipped = []
  for (const block of splitDiff(patchText)) {
    const d = decide(block.header)
    if (!d || !APPLYABLE.has(d.class)) {
      skipped.push({ header: block.header, ...d })
      continue
    }
    kept.push(translateBlock(block, names, { translate: d.translate }))
  }
  return { patch: kept.join(''), kept: kept.length, skipped }
}

/** The classes that go into `apply.patch`. Everything else is reported, never applied. */
export const APPLYABLE = new Set(['modified', 'verbatim'])

// ---------------------------------------------------------------- release notes

/** Where a plan run copies each release note in range, relative to its work dir. */
export const NOTES_SUBDIR = 'notes'

/**
 * The path, relative to the repo root, where a plan run puts a release note — the one a copy can
 * read. The note's own path (`docs/upgrades/X.Y.Z.md`) is the KIT's: in a copy, a note newer than
 * the copy does not exist there until `--apply` writes it, so an agent that reads the report
 * before applying got "file does not exist" for every note in range.
 */
export function notePath(workDir, noteFile) {
  const base = noteFile.split('/').pop()
  return workDir ? `${workDir}/${NOTES_SUBDIR}/${base}` : `${NOTES_SUBDIR}/${base}`
}

/**
 * The "Release notes" lines of the text report. A dry run writes nothing, so it names the note at
 * the kit ref instead (`<ref>:<path>`, what `git show` takes), labelled as such, rather than a
 * local path that is not there.
 */
export function noteReportLines(notes, applicable, { workDir, dryRun = false, toRef }) {
  if (notes.length === 0) return []
  const lines = [
    '',
    dryRun
      ? `Release notes (in the kit at ${toRef} — dry run, not copied here; a plan run writes them to ${workDir}/${NOTES_SUBDIR}/):`
      : `Release notes (read them here — docs/upgrades/ gets them only with --apply):`,
  ]
  for (const n of notes) {
    const where = dryRun ? `${toRef}:${n.file}` : notePath(workDir, n.file)
    lines.push(`  ${n.version}  ${where}${applicable.includes(n) ? '' : '  (not applicable here)'}`)
  }
  return lines
}

const unquote = s => s.replace(/^["']|["']$/g, '')

/**
 * Split the inside of an inline `[a, b]` list. Quote-aware, because a `migrations` entry is a
 * human sentence and sentences contain commas — splitting on every comma silently turns one
 * description into two fragments, which is a corrupted release note rather than a failed one.
 */
function splitInlineList(inner) {
  if (inner.trim() === '') return []
  const items = []
  let current = ''
  let quote = null
  for (const ch of inner) {
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === ',') {
      items.push(current.trim())
      current = ''
    } else current += ch
  }
  items.push(current.trim())
  return items.filter(s => s !== '')
}

/**
 * Parse the YAML frontmatter of a `docs/upgrades/X.Y.Z.md`. Deliberately a tiny scalar/list
 * reader rather than a YAML dependency: the shape is fixed and asserted by a test, and the kit
 * ships no YAML parser.
 *
 * A list may be inline (`areas: [api, ui]`) or a block sequence — three long `migrations`
 * descriptions read far better one per line, and that is how a person writes them:
 *
 *     migrations:
 *       - "messages gains nullable provider and model columns"
 *
 * `exports` (a fragment's declared export changes, a release's export table) is the one list of
 * MAPS: each `- key: value` item, continued by deeper-indented `key: value` lines, is an object.
 *
 *     exports:
 *       - row: kit-sdk/./ai#AgentToolContext
 *         change: compatible
 */
export function parseNote(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
  if (!m) return null
  const data = {}
  const lines = m[1].split('\n')
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([a-z_]+):\s*(.*)$/)
    if (!kv) continue
    const [, key, rawValue] = kv
    const value = rawValue.trim()
    if (value.startsWith('[')) data[key] = splitInlineList(value.slice(1, -1))
    else if (value === '') {
      // `key:` with nothing after it: either a block sequence, or an empty scalar.
      const items = []
      for (let j = i + 1; j < lines.length; j++) {
        const item = lines[j].match(/^(\s+)-\s+(.*)$/)
        if (MAP_LIST_KEYS.includes(key) && item) {
          const entry = {}
          const first = item[2].match(/^([a-z_]+):\s*(.*)$/)
          if (first) entry[first[1]] = unquote(first[2].trim())
          else entry.$text = unquote(item[2].trim())
          const depth = item[1].length
          for (; j + 1 < lines.length; j++) {
            const more = lines[j + 1].match(/^(\s+)([a-z_]+):\s*(.*)$/)
            if (!more || more[1].length <= depth) break
            entry[more[2]] = unquote(more[3].trim())
          }
          items.push(entry)
          i = j
          continue
        }
        if (!item) break
        items.push(unquote(item[2].trim()))
        i = j
      }
      data[key] = items.length > 0 ? items : null
    } else if (value === 'null' || value === '~') data[key] = null
    else if (value === 'true' || value === 'false') data[key] = value === 'true'
    else data[key] = unquote(value)
  }
  return { data, body: m[2] }
}

/** The frontmatter lists whose items are maps (`- key: value`), not scalars. */
const MAP_LIST_KEYS = Object.freeze(['exports'])

// ---------------------------------------------------------------- export changes

/**
 * A row of the kit's ledger, as an `exports` entry names it: `<package>/<subpath>#<name>`
 * (`kit-sdk/./ai#AgentToolContext`), the key `docs/ledger/<package>.json` files it under.
 */
export const EXPORT_ROW_RE = /^[a-z][a-z0-9-]*\/\.(?:\/[\w.@/-]+)?#[A-Za-z_$][\w$]*$/

/**
 * What a FRAGMENT may declare about a public export it changed on purpose, the closed set:
 *
 * - `compatible` — its shape (hash) changed and every caller still compiles and behaves: an
 *   optional member or parameter added to an input, a parameter widened, a return narrowed;
 * - `breaking` — its shape changed incompatibly. Only for a row (or, with `member`, a member of
 *   it) deprecated in a released ledger at least one minor before the release that ships it;
 * - `removed` — the export is gone, or is no longer public. Same condition.
 *
 * A row added, and a row or member deprecated (its `@deprecated` tag), need no entry: the ledger
 * diff finds them, and the release writes them into its note.
 */
export const FRAGMENT_EXPORT_CHANGES = Object.freeze(['compatible', 'breaking', 'removed'])
/** What a RELEASE note's `exports` may say: a fragment's three, plus what the diff found. */
export const NOTE_EXPORT_CHANGES = Object.freeze([
  ...FRAGMENT_EXPORT_CHANGES,
  'added',
  'deprecated',
])

/**
 * Everything wrong with a note's (or fragment's) `exports` list, as sentences. Absent is fine.
 * Only the SHAPE: whether a named row exists or changed is the ledger diff's to say
 * (`release-check --unreleased` and `kit:release`, in the kit repository).
 */
export function exportsProblems(data, { fragment = false, say = m => m } = {}) {
  if (!('exports' in data) || data.exports === null) return []
  if (!Array.isArray(data.exports)) return [say('exports must be a list')]
  const allowed = fragment ? FRAGMENT_EXPORT_CHANGES : NOTE_EXPORT_CHANGES
  const problems = []
  for (const [i, entry] of data.exports.entries()) {
    const at = `exports[${i}]`
    if (typeof entry !== 'object' || entry === null || '$text' in entry) {
      problems.push(
        say(`${at} must be a map: \`- row: <package>/<subpath>#<name>\` then \`change: …\``)
      )
      continue
    }
    for (const key of Object.keys(entry)) {
      if (!['row', 'change', 'member', 'use'].includes(key)) {
        problems.push(say(`${at} has '${key}', which is not one of row, change, member, use`))
      }
    }
    if (!EXPORT_ROW_RE.test(String(entry.row ?? ''))) {
      problems.push(
        say(`${at}.row is '${entry.row}', expected a ledger key: <package>/<subpath>#<name>`)
      )
    }
    if (!allowed.includes(entry.change)) {
      problems.push(say(`${at}.change is '${entry.change}', expected one of ${allowed.join(', ')}`))
    }
    if ('member' in entry && !['breaking', 'deprecated'].includes(entry.change)) {
      problems.push(say(`${at} names a member, which only a 'breaking' change carries`))
    }
    if (fragment && 'use' in entry) {
      problems.push(
        say(`${at} has 'use': a replacement is the \`@deprecated Use X.\` tag's to say`)
      )
    }
  }
  if (
    fragment &&
    data.breaking !== true &&
    data.exports.some(e => e && (e.change === 'breaking' || e.change === 'removed'))
  ) {
    problems.push(
      say("exports declares a 'breaking' or 'removed' change, so breaking must be true")
    )
  }
  return problems
}

/** Every `exports` entry of the parts (`{ name, text }`), each with the part it came from. */
export function exportDeclarations(parts) {
  const out = []
  for (const part of parts ?? []) {
    const list = parseNote(part.text ?? '')?.data?.exports
    if (!Array.isArray(list)) continue
    for (const e of list) if (e && typeof e === 'object') out.push({ ...e, file: part.name })
  }
  return out
}

/** The headings every note must carry, in this order. */
export const NOTE_HEADINGS = Object.freeze([
  '## What changed',
  '## How to apply',
  '## Conflicts to expect',
  '## Verify',
])

/** The frontmatter fields that must be lists, even when empty. */
const NOTE_LIST_FIELDS = Object.freeze([
  'migrations',
  'areas',
  'touches_surfaces',
  'requires_surfaces',
])

/**
 * Everything wrong with one porting note, as sentences. Empty means it is well formed.
 *
 * **One statement of the note schema, for every reader of it.** It was written out in four places
 * and the four had already drifted — most expensively over retired surfaces: only the test knew
 * that an id a LATER release removed must still be accepted, so `release-check.mjs --tag 0.3.0`
 * reported a released note as broken over a surface 0.6.0 had deliberately deleted. The kit could
 * not re-verify its own history, and the note it complained about is one it forbids rewriting.
 *
 * Pure, so a test can drive it over fixtures as well as over the notes on disk:
 *
 *   - `version` is the filename's stem. Pass `null` for `unreleased.md`, which has no version and
 *     no date yet, and both checks are skipped rather than failed.
 *   - `expectPrevious` is checked only when given, because the CALLER is what knows the chain;
 *     the baseline note expects the string `'null'`.
 *   - `surfaceIds` null skips the surface check entirely — the honest answer when the caller has no
 *     manifest, rather than reporting every id in the note as unknown.
 *   - `retiredSurfaceIds` is `.rocketflare.json`'s `retiredSurfaces`: ids that were real when the
 *     note was written and have since been removed on purpose.
 */
/**
 * A note's length guide. Past it the note still passes every check — a big release is allowed —
 * but `release-check --unreleased` and `kit:release` say so, because a note that keeps growing is a
 * release that is due: every copy ports it in one sitting.
 */
export const NOTE_LINES_GUIDE = 150

/** The warning line for an over-long note, or null when it is within the guide. */
export function noteLengthWarning(text, file = 'the note') {
  const lines = text.replace(/\n$/, '').split('\n').length
  if (lines <= NOTE_LINES_GUIDE) return null
  return `warning: ${file} is ${lines} lines (guide: ${NOTE_LINES_GUIDE}) — this is becoming a big update; consider cutting a release`
}

export function noteProblems(
  text,
  {
    file = 'the note',
    version = null,
    expectPrevious,
    surfaceIds = null,
    retiredSurfaceIds = {},
    // Named by the caller rather than written here: the provenance file keeps the KIT's name in a
    // renamed copy, so a literal in this file would be rewritten into one that does not exist.
    manifestFile = 'the manifest',
  } = {}
) {
  const problems = []
  const say = message => `${file}: ${message}`
  const parsed = parseNote(text)
  if (!parsed) return [say('no YAML frontmatter')]
  const { data, body } = parsed

  if (version !== null && data.version !== version) {
    problems.push(say(`frontmatter version is '${data.version}', the filename says '${version}'`))
  }
  if (version !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(data.date ?? ''))) {
    problems.push(say(`date is '${data.date}', expected YYYY-MM-DD`))
  }
  if (expectPrevious !== undefined && (data.previous ?? 'null') !== expectPrevious) {
    problems.push(
      say(
        `previous is '${data.previous}', expected '${expectPrevious}' — the chain /rf-upgrade walks must be unbroken`
      )
    )
  }
  for (const key of ['breaking', 'manual']) {
    if (typeof data[key] !== 'boolean') problems.push(say(`${key} must be true or false`))
  }
  for (const key of NOTE_LIST_FIELDS) {
    if (!Array.isArray(data[key])) problems.push(say(`${key} must be a list`))
  }
  // Optional: a release with no ledger diff, and every note before the ledger, carries none.
  problems.push(...exportsProblems(data, { fragment: version === null, say }))
  // Optional, and only ever checked when present: notes released before it existed carry none.
  if ('app_steps' in data) {
    if (!Array.isArray(data.app_steps)) problems.push(say('app_steps must be a list'))
    for (const step of Array.isArray(data.app_steps) ? data.app_steps : []) {
      if (!APP_STEPS[step]) {
        problems.push(
          say(`app_steps names '${step}', which is not one of ${Object.keys(APP_STEPS).join(', ')}`)
        )
      }
    }
  }
  // Optional, and the replant release's alone: a fragment may carry it (the release folds it in),
  // a released note only when it is that release's.
  if ('replant' in data) {
    if (data.replant !== true) problems.push(say('replant must be true, or left out'))
    else if (version !== null && data.version !== REPLANT_RELEASE) {
      problems.push(
        say(`replant: true is ${REPLANT_RELEASE}'s alone (REPLANT_RELEASE), not ${data.version}'s`)
      )
    }
  }
  for (const m of data.migrations ?? []) {
    if (/\.sql$|^\d{4}_/.test(m)) {
      problems.push(
        say(
          `migrations names a file ('${m}') — describe the change; an adopter regenerates their own`
        )
      )
    }
  }
  if (surfaceIds) {
    const known = new Set(surfaceIds)
    for (const key of ['touches_surfaces', 'requires_surfaces']) {
      for (const id of data[key] ?? []) {
        // A surface a later release retired is still named by every note that shipped before it,
        // and released history is never rewritten — so it is accepted rather than reported.
        if (retiredSurfaceIds[id]) continue
        if (!known.has(id)) {
          problems.push(say(`${key} names '${id}', which is not a surface in ${manifestFile}`))
        }
      }
    }
  }
  let cursor = -1
  for (const heading of NOTE_HEADINGS) {
    const found = body.indexOf(`\n${heading}`)
    if (found === -1) problems.push(say(`missing the '${heading}' heading`))
    else if (found < cursor) problems.push(say(`'${heading}' is out of order`))
    else cursor = found
  }
  return problems
}

// ---------------------------------------------------------------- app-side steps

/**
 * The app-side steps a porting note may name in `app_steps`: what `kit:upgrade` does in a COPY for
 * a change the copy's own code has to follow. A contract change (a field becoming required, a
 * removal) is invisible to the plugin matrix wherever it lands in app code, so it ships one of
 * these — `decision:<id>`, a manual decision `kit:upgrade --decide <id>` walks with the person, or
 * `codemod:<id>`, a mechanical rewrite — and the note names it. `scripts/release.mjs` refuses a
 * release whose note carries a `breaking: true` part naming none ({@link breakingWithoutAppStep}).
 *
 * Keyed `<kind>:<id>`; the value says what it does, for the error that lists them.
 */
export const APP_STEPS = Object.freeze({
  'decision:tool-egress':
    'every app-owned tool without an `egress` answer: a proposal per tool from its handler, one question each, one confirmation writes them (`kit:upgrade --decide tool-egress`)',
})

/** The `app_steps` every note in `notes` (`{ text }`) names, in order, once each. */
export function appStepsOf(notes) {
  const out = []
  for (const n of notes ?? []) {
    const steps = parseNote(n.text ?? '')?.data?.app_steps
    for (const step of Array.isArray(steps) ? steps : []) if (!out.includes(step)) out.push(step)
  }
  return out
}

/**
 * Policy: a `breaking` change reaches an app only with a step the app can run. For each part of a
 * release (`{ name, text }` — a fragment, or the legacy `unreleased.md`) that says
 * `breaking: true`, a sentence when it names no `app_steps`, or names one that is not in
 * {@link APP_STEPS}. Empty means the release may be cut.
 *
 * The one exemption is the replant release ({@link REPLANT_RELEASE}): `scripts/release.mjs` skips
 * this check when a part says `replant: true` and the version is that release, because no copy
 * ports it. Every release after it is held to the rule again.
 */
export function breakingWithoutAppStep(parts) {
  const out = []
  for (const part of parts ?? []) {
    const data = parseNote(part.text ?? '')?.data
    if (data?.breaking !== true) continue
    const steps = Array.isArray(data.app_steps) ? data.app_steps : []
    if (steps.length === 0) {
      out.push(
        `${part.name}: breaking: true but names no app_steps — a breaking change ships a ` +
          `kit:upgrade step for app code (${Object.keys(APP_STEPS).join(', ')}, or a new ` +
          'decision:<id> / codemod:<id> in APP_STEPS), named in the note'
      )
    }
    for (const step of steps) {
      if (!APP_STEPS[step])
        out.push(`${part.name}: app_steps names '${step}', which kit:upgrade does not have`)
    }
  }
  return out
}

// ---------------------------------------------------------------- porting-note fragments

/**
 * A pending change's porting note, one file per pull request: `<notesDir>/unreleased/<slug>.md`
 * (kit and plugin repositories only — `kitOnly`, so a copy never has the directory).
 *
 * One shared `unreleased.md` meant every two open pull requests conflicted on it. A fragment is
 * that file's shape cut down to ONE change: the same four headings, and only the frontmatter
 * fields that describe a change — the release fills `version`, `previous` and `date` when
 * `pnpm kit:release` folds every fragment (and a non-empty `unreleased.md`) into `X.Y.Z.md`.
 * Steps are written unnumbered; the release numbers them. `order: first` (or `last`, or an
 * integer, lower first) moves a fragment's steps ahead of the rest.
 */
export const FRAGMENTS_SUBDIR = 'unreleased'
export const FRAGMENT_README = 'README.md'
/** A fragment's filename: a short kebab-case slug, the branch topic usually. */
export const FRAGMENT_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/
/** The frontmatter a fragment may carry. Everything else is the release's to write. */
export const FRAGMENT_KEYS = Object.freeze([
  'breaking',
  'app_steps',
  'replant',
  'migrations',
  'areas',
  'touches_surfaces',
  'requires_surfaces',
  'manual',
  'order',
  'exports',
])

/** `docs/upgrades` → `docs/upgrades/unreleased`. */
export function fragmentsDir(notesDir = 'docs/upgrades') {
  return `${notesDir.replace(/\/+$/, '')}/${FRAGMENTS_SUBDIR}`
}

/** Is `relPath` a fragment of the notes in `notesDir`? Its README is not one. */
export function isFragmentPath(relPath, notesDir = 'docs/upgrades') {
  const prefix = `${fragmentsDir(notesDir)}/`
  if (!relPath.startsWith(prefix)) return false
  const name = relPath.slice(prefix.length)
  return !name.includes('/') && name.endsWith('.md') && name !== FRAGMENT_README
}

/**
 * Does a list of changed paths carry a porting note for `notesDir`: the legacy `unreleased.md`, or
 * any fragment? The pre-commit nudge asks exactly this; the CI gate (`unreleasedVerdict` in
 * `release-check.mjs`) asks it too and also checks the fragment still exists and is well formed.
 */
export function recordsPortingNote(changed, notesDir = 'docs/upgrades') {
  return (changed ?? []).some(
    f => f === `${notesDir.replace(/\/+$/, '')}/unreleased.md` || isFragmentPath(f, notesDir)
  )
}

/**
 * A fragment's `order` as a sort rank: absent is 0, `first` -Infinity, `last` +Infinity, an
 * integer itself. `null` means the value is not one of those.
 */
export function fragmentRank(order) {
  if (order === undefined || order === null) return 0
  if (order === 'first') return Number.NEGATIVE_INFINITY
  if (order === 'last') return Number.POSITIVE_INFINITY
  if (/^-?\d+$/.test(String(order))) return Number(order)
  return null
}

/** The `## ` headings of a body, in order. */
const headingsOf = body => body.split('\n').filter(l => /^## /.test(l))

/** The text under `heading`, up to the next `## `, trimmed; null when the heading is absent. */
export function sectionOf(body, heading) {
  const lines = body.split('\n')
  const at = lines.indexOf(heading)
  if (at === -1) return null
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l))
  return lines
    .slice(at + 1, end === -1 ? undefined : end)
    .join('\n')
    .trim()
}

/**
 * Everything wrong with one fragment, as sentences — `noteProblems` (the note schema, so a
 * fragment's lists, booleans, migrations and surfaces obey exactly the rules a note's do) plus
 * what is particular to a fragment: no release fields, a valid `order`, exactly the four headings,
 * and a summary, steps and checks to fold in.
 */
export function fragmentProblems(text, options = {}) {
  const { file = 'the fragment' } = options
  const say = message => `${file}: ${message}`
  const parsed = parseNote(text)
  if (!parsed) return [say('no YAML frontmatter')]
  const problems = []
  const name = file.split('/').pop()
  if (name.endsWith('.md') && !FRAGMENT_NAME_RE.test(name)) {
    problems.push(say(`'${name}' is not a short kebab-case name, e.g. unreleased-fragments.md`))
  }
  for (const key of Object.keys(parsed.data)) {
    if (['version', 'previous', 'date'].includes(key)) {
      problems.push(say(`carries '${key}' — a fragment has none; the release fills it`))
    } else if (!FRAGMENT_KEYS.includes(key)) {
      problems.push(say(`'${key}' is not a fragment field (${FRAGMENT_KEYS.join(', ')})`))
    }
  }
  if (fragmentRank(parsed.data.order) === null) {
    problems.push(say(`order is '${parsed.data.order}', expected first, last or an integer`))
  }
  problems.push(...noteProblems(text, { ...options, file, version: null }))
  const { body } = parsed
  for (const heading of headingsOf(body)) {
    if (!NOTE_HEADINGS.includes(heading)) {
      problems.push(say(`'${heading}' is not one of the four headings a note has`))
    } else if (headingsOf(body).filter(h => h === heading).length > 1) {
      problems.push(say(`'${heading}' appears more than once`))
    }
  }
  const changed = sectionOf(body, '## What changed')
  if (changed !== null) {
    if (changed === '' || /^_Nothing yet\./.test(changed)) {
      problems.push(say("'## What changed' is empty — open it with one summary sentence"))
    }
    if (changed.split('\n').some(l => /^###+\s/.test(l))) {
      problems.push(say("'## What changed' has a sub-heading — one bullet per change instead"))
    }
  }
  for (const heading of ['## How to apply', '## Conflicts to expect', '## Verify']) {
    if (sectionOf(body, heading) === '') problems.push(say(`'${heading}' is empty`))
  }
  return [...new Set(problems)]
}

/** `-1 | 0 | 1`, comparing `X.Y.Z` numerically. */
export function compareVersions(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1
  }
  return 0
}

export const VERSION_RE = /^\d+\.\d+\.\d+$/

/**
 * Does `text` carry a `## <version>` section?
 *
 * Anchored, and the anchoring is the whole point: `changelog.includes('## 0.6.1')` also matches
 * `## 0.6.10`, so the day a kit reaches a two-digit patch the tag gate starts passing on a section
 * that belongs to a different release — and passing is the dangerous direction here.
 */
export function hasChangelogSection(text, version) {
  return new RegExp(`^## ${version.replace(/\./g, '\\.')}(\\s|$)`, 'm').test(text)
}

/**
 * The `## X.Y.Z — <date>` section a release prepends to `CHANGELOG.md`, from one entry per note.
 *
 * ONE entry renders exactly as it always has — a summary paragraph, then the link — because the
 * kit and every single-plugin repository have exactly one porting note per release and their
 * changelogs are already written that way. SEVERAL entries is the plugin monorepo (D31), where one
 * release covers every plugin in the repository: an unlabelled paragraph followed by three links
 * says nothing about which summary belongs to which plugin, so each one is named.
 */
export function changelogSection(version, date, entries) {
  const body =
    entries.length === 1
      ? `${entries[0].summary}\n[Porting note](${entries[0].note}).\n`
      : entries.map(e => `**${e.id}** — ${e.summary}\n[Porting note](${e.note}).\n`).join('\n')
  return `## ${version} — ${date}\n\n${body}\n`
}

/**
 * Put `section` above the newest existing one, or at the end of a changelog that has none yet.
 * Split out of `scripts/release.mjs` only so that a test can drive it.
 */
export function prependChangelogSection(text, section) {
  const at = text.indexOf('\n## ')
  return at === -1 ? `${text}\n${section}` : text.slice(0, at + 1) + section + text.slice(at + 1)
}

// ---------------------------------------------------------------- behaviour changes

/**
 * What counts as a BEHAVIOUR change for the porting-note rule: source under `apps/` or `packages/`,
 * excluding tests and markdown.
 *
 * One definition, two readers — `packages/kit-tools/bin/release-check.mjs --unreleased` (the CI gate) and
 * `scripts/changelog-nudge.mjs` (the pre-commit hook). They have to agree by construction: a hook
 * that nudges for a file CI ignores teaches people to ignore the hook, and one that stays quiet for
 * a file CI fails on is worse still.
 */
export const BEHAVIOUR_PATH_RE = /^(apps|packages)\//
export const BEHAVIOUR_EXEMPT_RE = /(^|\/)(tests?|__tests__)\/|\.test\.(ts|tsx)$|\.md$/

/**
 * The subset of `changed` that needs an entry in `docs/upgrades/unreleased.md`.
 *
 * `within` is the subdirectory the predicate is applied INSIDE, and it exists for the plugin
 * MONOREPO (D31). There a plugin's source is `plugins/<id>/apps/web/src/...`, so the bare
 * `^(apps|packages)/` matches nothing at all and the gate passes silently on every change it was
 * written to catch — the worst failure this check has, because it looks exactly like success.
 * Stripping the prefix first asks the same question of the plugin's own tree; what comes back is
 * still repo-root-relative, because that is what the caller compares against the list of changed
 * paths it was handed. Empty (the default) is the kit and a single-plugin repository, unchanged.
 */
export function behaviourFiles(changed, { within = '' } = {}) {
  const prefix = within === '' ? '' : `${within.replace(/\/+$/, '')}/`
  return (changed ?? []).filter(f => {
    if (!f.startsWith(prefix)) return false
    const rel = f.slice(prefix.length)
    return BEHAVIOUR_PATH_RE.test(rel) && !BEHAVIOUR_EXEMPT_RE.test(rel)
  })
}

// ---------------------------------------------------------------- default plugins (D31, decision 5)

/**
 * The `defaultPlugins` list from `.rocketflare.json`, normalised.
 *
 * **The shape is an OBJECT per entry** — `{ id, repo, ref?, subdir? }` — because a default plugin
 * has to be installable by a machine that has only this file: a bare id says nothing about where
 * the plugin comes from, and decision 13 already made `repo` required of every plugin manifest for
 * exactly that reason. `ref` is the pinned tag CI installs (omitted = the repository's default
 * branch, which is a moving target and only sensible while a plugin is being written). A plain
 * STRING is accepted and normalised to `{ id, repo: null }` so an older manifest still parses, but
 * it has no repo and every consumer below reports that as a problem rather than guessing a URL.
 */
export function defaultPluginEntries(manifest) {
  return (manifest?.defaultPlugins ?? []).map(entry =>
    typeof entry === 'string'
      ? { id: entry, repo: null, ref: null, subdir: '' }
      : {
          id: entry.id ?? null,
          repo: entry.repo ?? null,
          ref: entry.ref ?? null,
          subdir: entry.subdir ?? '',
        }
  )
}

/**
 * A vendored plugin is the kit's own: the same repository, with no subdirectory (§16).
 *
 * **One implementation, and it lives here because everything else can import it.** There were two,
 * and they did not agree: this one normalises the URL (a trailing `/` or a missing `.git` still
 * names the same repository) while `plugin-lib.mjs`'s compared the strings exactly — so one plugin
 * could be vendored for `kit:release` and third-party for `plugin check`, in one checkout, over one
 * manifest. `plugin-lib.mjs` re-exports this under the same name; the dependency can only run that
 * way round, since `plugin-lib.mjs` already imports this file.
 *
 * Takes anything shaped `{ repo, subdir }` — a `defaultPlugins` entry and a surface's `source`
 * block are the two callers, and they are the same two fields.
 */
export function isVendored(source, kitRepo) {
  // Trailing slashes FIRST, then `.git` — the other order leaves `…/rocketflare.git/` as
  // `…/rocketflare.git` while the bare form normalises to `…/rocketflare`, so the same repository
  // reads as two. (The implementation this replaced had exactly that bug, unnoticed because
  // nothing ever passed it a trailing slash.)
  const norm = r =>
    (r ?? '')
      .trim()
      .replace(/\/+$/, '')
      .replace(/\.git$/, '')
  const repo = norm(source?.repo)
  return repo !== '' && repo === norm(kitRepo) && (source?.subdir ?? '') === ''
}

/**
 * Why this version must NOT be released — one sentence per problem, empty when it may be.
 *
 * Pure: `resolve(entry)` is injected and does the I/O (reach the repository, read its
 * `rocketflare-plugin.json`). It returns `{ ok, reason?, minKit?, legacyRange?, version? }`.
 *
 * What this proves and what it does not, stated plainly because the difference matters: it proves
 * every default plugin is still FETCHABLE at the ref the kit pins, and that the version being cut
 * is at or above the `minKit` floor it declares — one integer comparison, no range language. It
 * does not prove that plugin's tests pass against it, and nothing a release script can do proves
 * that. The kit's own CI installs every CI plugin and runs the full gate on the release
 * commit (`.github/workflows/kit.yml`), and each plugin repository runs the mirrored check against
 * the kit (`.github/workflows/plugin-ci.yml`). Those two are the compatibility proof; this is the
 * stop that catches a pin nobody updated.
 *
 * A VENDORED entry (the kit's own repository, no subdirectory) is exempt from the floor check for
 * the reason §16 gives: the same release cut both, so the floor describes the kit it shipped inside
 * rather than a compatibility claim.
 */
/**
 * Everything malformed about a `defaultPlugins` LIST, as sentences — the shape check, with no I/O.
 *
 * One validator, four callers: `defaultPluginProblems` below, `planDefaultPlugins` (the bootstrap
 * step), and the two GitHub workflows, which now reach it through `scripts/default-plugins.mjs`
 * rather than each inlining a `node -e` block. They had already drifted: the bootstrap called a
 * bare string "not an object", this file called it an id with no repo, and the workflows only ever
 * checked truthiness — three answers to one question, in the file that decides what a fresh clone
 * installs.
 */
export function defaultPluginEntryProblems(entries) {
  const problems = []
  const seen = new Set()
  for (const entry of entries ?? []) {
    if (!entry.id) {
      problems.push('a defaultPlugins entry has no "id"')
      continue
    }
    if (seen.has(entry.id)) problems.push(`defaultPlugins lists '${entry.id}' twice`)
    seen.add(entry.id)
    if (!entry.repo) {
      problems.push(
        `defaultPlugins '${entry.id}' has no "repo" — a default plugin CI cannot fetch is a default plugin nobody can install`
      )
    }
  }
  return problems
}

export function defaultPluginProblems(entries, version, resolve, { kitRepo = null } = {}) {
  // Shape first, and every shape problem at once: somebody fixing a hand-edited list wants the
  // whole of it, not one sentence per run.
  const problems = defaultPluginEntryProblems(entries)
  for (const entry of entries) {
    const id = entry.id ?? '(unnamed)'
    if (!entry.id || !entry.repo) continue
    const resolved = resolve(entry) ?? { ok: false, reason: 'not resolved' }
    if (!resolved.ok) {
      problems.push(
        `defaultPlugins '${id}' (${entry.repo}${entry.ref ? `@${entry.ref}` : ''}): ${resolved.reason}`
      )
      continue
    }
    if (isVendored(entry, kitRepo)) continue
    const at = resolved.version ? ` ${resolved.version}` : ''
    const floor = resolved.minKit
    // Three answers, three fixes, and conflating any two of them is how this gate stops meaning
    // anything: a plugin still on the OLD shape, a plugin whose declaration could not be read at
    // all, and a plugin that read fine and does not admit the version being cut.
    if (floor == null) {
      problems.push(
        resolved.legacyRange
          ? `defaultPlugins '${id}'${at} declares requires.kit '${resolved.legacyRange}', a semver RANGE this kit no longer reads — release the plugin with a top-level "minKit": "X.Y.Z" instead (one floor, no ceiling), then repin it here`
          : `defaultPlugins '${id}': cannot read its minKit floor — install it (\`pnpm plugin add\`) or keep a mirror, so the pin can be checked`
      )
      continue
    }
    // A floor that is not one bare version is the old shape wearing the new field's name, and it
    // is reported rather than approximated: there is no range machinery left here to fall back on.
    if (!VERSION_RE.test(floor)) {
      problems.push(
        `defaultPlugins '${id}'${at} declares minKit '${floor}', which is not a bare X.Y.Z version — minKit is a FLOOR, not a range`
      )
      continue
    }
    if (compareVersions(version, floor) < 0) {
      problems.push(
        `defaultPlugins '${id}'${at} needs kit ${floor} or newer, and this release is ${version} — raise the version, or repin to a plugin release that supports it`
      )
    }
  }
  return problems
}

// ---------------------------------------------------------------- repairs of older upgrades

/**
 * A link to a page of the kit's website (`rocketflare.dev/<path>`) with nothing before it that
 * makes it an app address — the rule `KIT.sitePattern` uses, plus the page path.
 */
const KIT_SITE_LINK = /(?<![\w.@-])rocketflare\.dev\/[\w/.#-]*/g
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The kit-website links an older name map rewrote into the app's domain, put back.
 *
 * Until `KIT.sitePattern`, the rename and every upgrade translated `rocketflare.dev/plugins`,
 * `/install.sh` and `/security/…` like an app address, so a copy's plugin catalogue URL, its
 * installer line and its link to the kit's security page named pages of the app's OWN domain that
 * do not exist. The current map keeps them, but nothing re-translates a file the kit has not
 * changed since, so the upgrade repairs it: for each such link in the KIT's version of the same
 * file (`kitText`, untranslated), its mistranslated form (`<domain>/<path>` with no subdomain or
 * `@` before it) is put back in the copy's text. Only links the kit's own file carries are
 * touched, so an app page of the same path in another file is left alone; a bare mention of the
 * site, with no path, is never touched — it reads the same as the app's own apex.
 *
 * Pure: `{ text, repaired: [{ from, to, count }] }`, `text` identical when nothing changed.
 */
export function kitSiteRepairs(copyText, kitText, names) {
  const repaired = []
  if (!names?.domain || typeof copyText !== 'string' || typeof kitText !== 'string') {
    return { text: copyText, repaired }
  }
  const links = [...new Set(kitText.match(KIT_SITE_LINK) ?? [])].sort((a, b) => b.length - a.length)
  let text = copyText
  for (const link of links) {
    const wrong = names.domain + link.slice('rocketflare.dev'.length)
    if (wrong === link) continue
    let count = 0
    text = text.replace(new RegExp(`(?<![\\w.@-])${escapeRe(wrong)}(?![\\w-])`, 'g'), () => {
      count += 1
      return link
    })
    if (count > 0) repaired.push({ from: wrong, to: link, count })
  }
  return { text: repaired.length > 0 ? text : copyText, repaired }
}

/**
 * The files that carry the app's LOOK (`docs/CONCEPTS.md` §7), and the part of each that is the
 * look: `theme-tokens.css` whole, the token blocks of `theme.css`, the `theme-color` of
 * `index.html`, the font imports of `main.tsx`. A copy that changed any of it has a look of its
 * own, which an upgrade must never restyle hunk by hunk — the 0.45.0 note said to decline the new
 * look, and the hunks that merged cleanly landed anyway: half a palette, and a font import whose
 * package was never added. The look changes only through `pnpm design:docs --adopt-default-look`.
 *
 * `index.css` is last: before the stylesheet was split it held the token blocks `theme.css` holds
 * now, so the release that splits it still sees a copy's own look there (`ownLookForAddedFile`
 * moves it). After the split its look part is empty on both sides, which says nothing.
 * `LOOK_FILES[0]` and `[1]` are the two token files `keepOwnLookTokens` reads.
 */
export const LOOK_FILES = Object.freeze([
  'apps/web/src/shared/theme-tokens.css',
  'apps/web/src/ui/theme.css',
  'apps/web/src/ui/index.html',
  'apps/web/src/ui/main.tsx',
  'apps/web/src/ui/index.css',
])

/** The look part of one of `LOOK_FILES`, normalised; null for any other path or no text. */
export function lookOf(relPath, text) {
  if (typeof text !== 'string') return null
  const tidy = t => t.replace(/[ \t]+$/gm, '').trim()
  switch (relPath) {
    case 'apps/web/src/shared/theme-tokens.css':
      return tidy(text)
    case 'apps/web/src/ui/theme.css':
    case 'apps/web/src/ui/index.css':
      return tokenBlocks(text)
        .map(b => `${b.kind} ${b.name ?? ''}{${tidy(text.slice(b.start, b.end))}}`)
        .join('\n')
    case 'apps/web/src/ui/index.html':
      return /<meta name="theme-color" content="([^"]*)"/.exec(text)?.[1] ?? ''
    case 'apps/web/src/ui/main.tsx':
      return (text.match(/^import\s+['"]@fontsource[^'"]*['"]/gm) ?? []).join('\n')
    default:
      return null
  }
}

/**
 * The look files whose look part differs between the copy (`local`) and the kit release it is
 * upgrading from (`base`, translated into the app's names), each a `{ path: text | null }` map.
 * Empty means the copy still wears the kit's look, and its look files port like any other. A
 * file missing on either side says nothing either way.
 */
export function lookDivergence({ local, base }) {
  return LOOK_FILES.filter(p => {
    const mine = lookOf(p, local?.[p] ?? null)
    const kit = lookOf(p, base?.[p] ?? null)
    return mine !== null && kit !== null && mine !== kit
  })
}

/** Why a look file is `manual` in a copy with a look of its own. */
export function lookManualReason(diverged) {
  const files = diverged.map(p => p.split('/').pop()).join(', ')
  return (
    `this app has its own look (${files} differ from the kit's): take only the hunks outside the ` +
    'look — the theme tokens, the `[data-theme]` blocks, `theme-color` and the font imports stay ' +
    'yours (the merged copy already keeps them, adding only the tokens the release introduced, ' +
    "derived from your palette); `pnpm design:docs --adopt-default-look` is the one way to take the kit's look"
  )
}

const FONT_IMPORT = /^import\s+['"]@fontsource[^'"]*['"].*$/

/** The first contiguous run of `@fontsource` import lines in `text`: `[first, last]` line indexes. */
function fontImportRun(lines) {
  const first = lines.findIndex(l => FONT_IMPORT.test(l))
  if (first === -1) return null
  let last = first
  while (last + 1 < lines.length && FONT_IMPORT.test(lines[last + 1])) last += 1
  return [first, last]
}

/**
 * `text` (a kit version of one of `LOOK_FILES`) with its look — the part `lookOf` reads — replaced
 * by the app's own (`ours`). Fed to a 3-way merge as both base and theirs, it makes the kit's
 * restyle invisible to the merge, so the merge lands every change OUTSIDE the look and none
 * inside it: the app's palette, radii, fonts and dark block stay exactly as they are, rather than
 * merging hunk by hunk into half the kit's look and half the app's. A token the kit ADDED comes
 * back separately, derived from the app's palette (`keepOwnLookTokens`).
 */
export function withOwnLook(relPath, text, ours) {
  if (typeof text !== 'string' || typeof ours !== 'string') return text
  switch (relPath) {
    case 'apps/web/src/shared/theme-tokens.css':
      return ours
    case 'apps/web/src/ui/theme.css':
    case 'apps/web/src/ui/index.css': {
      const own = tokenBlocks(ours)
      let out = text
      // From the end, so earlier offsets stay valid.
      for (const b of tokenBlocks(text).reverse()) {
        const mine = own.find(o => o.kind === b.kind && o.name === b.name)
        if (mine) out = out.slice(0, b.start) + ours.slice(mine.start, mine.end) + out.slice(b.end)
      }
      return out
    }
    case 'apps/web/src/ui/index.html': {
      const mine = /<meta name="theme-color" content="([^"]*)"/.exec(ours)?.[1]
      if (mine === undefined) return text
      return text.replace(
        /(<meta name="theme-color" content=")[^"]*(")/,
        (_, a, b) => `${a}${mine}${b}`
      )
    }
    case 'apps/web/src/ui/main.tsx': {
      const own = ours.split('\n')
      const theirs = text.split('\n')
      const a = fontImportRun(own)
      const b = fontImportRun(theirs)
      if (!a || !b) return text
      theirs.splice(b[0], b[1] - b[0] + 1, ...own.slice(a[0], a[1] + 1))
      return theirs.join('\n')
    }
    default:
      return text
  }
}

/**
 * A look file the release ADDS, in an app with its own look: the kit's new file with the app's
 * look written into it, or null when the app has no look of its own to move there. Today one
 * case: the release that splits the stylesheet adds `theme.css`, and a copy's own token blocks
 * are still in its `index.css` (`local` maps each look file to the copy's text). The kit's
 * `theme.css` keeps its header and takes the copy's blocks, matched by kind (`@theme`, light,
 * dark) as `withOwnLook` matches them.
 */
export function ownLookForAddedFile(relPath, kitText, local) {
  if (relPath !== 'apps/web/src/ui/theme.css' || typeof kitText !== 'string') return null
  const legacy = local?.['apps/web/src/ui/index.css']
  if (typeof legacy !== 'string' || tokenBlocks(legacy).length === 0) return null
  return withOwnLook(relPath, kitText, legacy)
}

/**
 * The tokens a release added, in an app with its own look: `addMissingTokens` over the merged
 * look files, with the target release's as the defaults. `files` and `defaults` are
 * `{ tokensCss, themeCss }`. Returns `{ tokensCss, themeCss, added, failing }`; a non-empty
 * `failing` leaves both files as they were (the app's own contrast has to be fixed first).
 */
export function keepOwnLookTokens(files, defaults) {
  if (
    [files, defaults].some(x => typeof x?.tokensCss !== 'string' || typeof x?.themeCss !== 'string')
  )
    return { ...files, added: [], failing: [] }
  const r = addMissingTokens({ current: files, defaults })
  if (r.failing.length > 0) return { ...files, added: [], failing: r.failing }
  return { tokensCss: r.tokensCss, themeCss: r.themeCss, added: r.added, failing: [] }
}

/**
 * The kit release a VENDORED plugin's file really is in this copy: the newest of `candidates`
 * (`[{ ref, text }]`, newest first, each already translated) whose text is byte-identical to the
 * copy's — or, failing that, identical once `normalise` (the copy's Biome) has formatted it — or
 * null when none is (local edits, or a name map that has moved since).
 *
 * The vendored plugin (`example-feature`) is ported like core since 0.44.0, but an upgrader older
 * than that skipped it as plugin-owned. A copy that crossed releases with one is stamped at a later
 * version while the plugin's files are still at the version it was made from, and an upgrade that
 * ports only its own hop's diff never brings them forward. Finding the real base turns that drift
 * back into an ordinary patch: base = that release, theirs = the target.
 */
export function matchingRelease(localText, candidates, { normalise = null } = {}) {
  if (typeof localText !== 'string') return null
  for (const c of candidates ?? []) if (c.text === localText) return c.ref
  // Then as the copy's formatter would leave each one (`formatText`): a release that differs only
  // in where the translation moved a line break or an import is still that release.
  if (normalise) {
    for (const c of candidates ?? []) {
      if (typeof c.text === 'string' && normalise(c.text) === localText) return c.ref
    }
  }
  return null
}
