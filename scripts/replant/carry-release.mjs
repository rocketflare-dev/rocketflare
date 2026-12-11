// The app's root version and CHANGELOG.md, which 1.0's rename restarts, and its LICENSE and
// SECURITY.md when it changed the kit's (its legal and disclosure choices); kit repository only.
import { leftover } from './carry-lib.mjs'

export const ROOT_PACKAGE = 'package.json'
export const CHANGELOG = 'CHANGELOG.md'
/** Files 1.0 ships whole that are the app's choice once it changed them: never replaced silently. */
export const LEGAL = Object.freeze(['LICENSE', 'SECURITY.md'])
/** Where the kit's MIT notice lives in an app with terms of its own (rf-adapt's checklist). */
export const KIT_NOTICE = 'LICENSES/kit-MIT.txt'

/** `packageJson` with its top-level `"version"` set, the rest as written; null if it has none. */
export function withVersion(packageJson, version) {
  const text = packageJson.replace(/^(\s*"version"\s*:\s*")[^"]*(")/m, `$1${version}$2`)
  try {
    return JSON.parse(text).version === version ? text : null
  } catch {
    return null
  }
}

function versionOf(text) {
  try {
    const v = JSON.parse(text ?? '').version
    return typeof v === 'string' ? v : null
  } catch {
    return null
  }
}

function versionLeftover(title) {
  return leftover('version', ROOT_PACKAGE, `${ROOT_PACKAGE}: ${title}`)
}

// On the file as the earlier seams left it: the config seam may have written it.
function carryVersion(ctx, writes, leftovers, notes) {
  const theirs = ctx.now(ROOT_PACKAGE)
  const app = versionOf(ctx.old(ROOT_PACKAGE))
  const planted = versionOf(theirs)
  if (app === null || planted === null) {
    const which = app === null ? "the app's" : "1.0's"
    leftovers.push(
      versionLeftover(
        `${which} root \`version\` could not be read: set it to the app's last released version by hand (git tag == root version)`
      )
    )
    return
  }
  if (app === planted) {
    notes.push(`${ROOT_PACKAGE}: the app's version ${app} is the one planted`)
    return
  }
  const text = withVersion(theirs, app)
  if (text === null) {
    leftovers.push(
      versionLeftover(`the app's version ${app} could not be set on 1.0's file: set it by hand`)
    )
    return
  }
  writes.push({ path: ROOT_PACKAGE, text, format: false })
  notes.push(
    `${ROOT_PACKAGE}: the app's version ${app} kept (the rename restarted it at ${planted})`
  )
}

export const seam = {
  id: 'release',
  title: 'the app’s release number, CHANGELOG.md, and a LICENSE or SECURITY.md it changed',
  run(ctx) {
    const writes = []
    const leftovers = []
    const notes = []
    carryVersion(ctx, writes, leftovers, notes)
    carryLegal(ctx, writes, leftovers, notes)
    const ours = ctx.oldBytes(CHANGELOG)
    if (ours === null) {
      notes.push(`${CHANGELOG}: the app had none: 1.0's empty one stays`)
      return { writes, leftovers, notes, covers: writes.length ? ctx.carryIds('release') : [] }
    }
    const theirs = ctx.nowBytes(CHANGELOG)
    if (theirs === null || Buffer.compare(theirs, ours) !== 0) {
      writes.push({ path: CHANGELOG, bytes: ours, mode: 'file' })
      notes.push(`${CHANGELOG}: the app's own, carried whole`)
    } else notes.push(`${CHANGELOG}: the app's is the one planted`)
    return { writes, leftovers, notes, covers: ctx.carryIds('release') }
  },
}

/**
 * LICENSE and SECURITY.md: the app's, whole, when it changed the kit's file at the pin (a
 * proprietary notice, its own disclosure address); 1.0's when it left the kit's as it was. One the
 * app deleted is an item: 1.0 plants the kit's, and whether the app wants one is its call.
 */
function carryLegal(ctx, writes, leftovers, notes) {
  for (const file of LEGAL) {
    const ours = ctx.oldBytes(file)
    const pinned = ctx.pin ? ctx.pin(file) : null
    if (ours === null) {
      if (pinned !== null && ctx.nowBytes(file) !== null) {
        leftovers.push(
          leftover(
            file,
            file,
            `${file}: the app deleted the kit's; 1.0 planted its own. Keep it, or delete it again (the app's choice)`
          )
        )
      }
      continue
    }
    if (pinned !== null && ours.toString('utf8') === pinned) continue
    const theirs = ctx.nowBytes(file)
    if (theirs !== null && Buffer.compare(theirs, ours) === 0) continue
    writes.push({ path: file, bytes: ours, mode: 'file' })
    notes.push(`${file}: the app's own (it changed the kit's), carried whole`)
    if (file === 'LICENSE') keepKitNotice(ctx, theirs, writes, notes)
  }
}

/**
 * The kit's code stays MIT in an app with its own LICENSE, and MIT requires its notice with every
 * copy: 1.0's `LICENSES/kit-MIT.txt` stays (the own-files carry may write the app's copy of it),
 * else it is written from 1.0's LICENSE, the notice of the code planted.
 */
function keepKitNotice(ctx, kitLicense, writes, notes) {
  if (ctx.nowBytes(KIT_NOTICE) !== null || ctx.oldBytes(KIT_NOTICE) !== null) {
    notes.push(`LICENSE: the kit's notice stays in ${KIT_NOTICE} (its code is MIT)`)
    return
  }
  if (kitLicense === null) return
  writes.push({ path: KIT_NOTICE, bytes: kitLicense, mode: 'file' })
  notes.push(`${KIT_NOTICE}: the kit's MIT notice, from 1.0's LICENSE, beside the app's own`)
}
