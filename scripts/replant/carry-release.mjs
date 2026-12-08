// The app's root version and CHANGELOG.md, which 1.0's rename restarts; kit repository only.
import { leftover } from './carry-lib.mjs'

export const ROOT_PACKAGE = 'package.json'
export const CHANGELOG = 'CHANGELOG.md'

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
  title: 'the app’s release number and CHANGELOG.md',
  run(ctx) {
    const writes = []
    const leftovers = []
    const notes = []
    carryVersion(ctx, writes, leftovers, notes)
    const ours = ctx.oldBytes(CHANGELOG)
    if (ours === null) {
      notes.push(`${CHANGELOG}: the app had none: 1.0's empty one stays`)
      return { writes, leftovers, notes, covers: [] }
    }
    const theirs = ctx.nowBytes(CHANGELOG)
    if (theirs === null || Buffer.compare(theirs, ours) !== 0) {
      writes.push({ path: CHANGELOG, bytes: ours, mode: 'file' })
      notes.push(`${CHANGELOG}: the app's own, carried whole`)
    } else notes.push(`${CHANGELOG}: the app's is the one planted`)
    return { writes, leftovers, notes, covers: ctx.carryIds('release') }
  },
}
