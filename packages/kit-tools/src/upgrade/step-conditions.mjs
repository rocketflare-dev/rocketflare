/**
 * A porting-note step's condition: when the step applies to an app. A "How to apply" step may end
 * with one HTML comment, which the release keeps when it folds the fragments and a rendered note
 * does not show:
 *
 *   <!-- applies: <condition> -->
 *   <!-- applies: edited <path>; resolve: take-kit -->
 *
 * One condition per step:
 *
 * - `always`: the step is for every app (an item, whatever its prose says);
 * - `info`: no item: the step is listed under "New in this release" in the upgrade's report;
 * - `edited <path>`: the app's file differs from its base release's (a package file byte for byte,
 *   a scaffold file rendered into the app's names); a path ending `/` is a folder, any file in it;
 * - `exists <path>`: the app has the file or folder;
 * - `grep <glob> <regex>`: the app wrote a match of `<regex>` (a JavaScript regular expression,
 *   everything after the glob, read with the `m` flag) in a file under `<glob>`: in a file the base
 *   release did not ship, or in one it shipped, a match the base release's file does not have.
 *   A glob over a folder of `apps/web/` searches the app's own plugin packages as well, their
 *   `src/` and `tests/` read as `apps/web/src/` and `apps/web/tests/`;
 * - `present <glob> <regex>`: a file the app has under `<glob>` matches `<regex>`, whoever wrote it:
 *   a decision about a line the kit shipped, which `grep` leaves out;
 * - `absent <glob> <regex>`: no file the app has under `<glob>` matches `<regex>`, whoever wrote
 *   it (true, too, when the app has no file there): a step for an app that LACKS something.
 *
 * A `<glob>` reads `*` and `**` only. One with neither that names a folder means every file in it.
 *
 * After the condition, `; resolve: take-kit` (only with `edited` of a file) asks the upgrade to
 * take the kit's file instead of merging the app's edit: the step's text is then what to do after
 * (the app's version is saved beside the report). The `;` is reserved for such clauses.
 *
 * `; done: <glob> <regex>` (not with `info` or `take-kit`) says how to tell the step's change is
 * in: once the files the upgrade leaves (its writes over the app's tree) hold a match under
 * `<glob>`, the step is done by the upgrade, not an item. An `absent <glob> <regex>` step needs
 * none: its own glob and regex are its `done` (the step adds what the app lacked), unless it
 * names another.
 *
 * A step with no comment keeps the upgrader's own reading of its prose. Pure: the parser has no
 * imports, so the release check, the fold and the upgrader read one grammar.
 */

/** The comment, anywhere in a step. */
const COMMENT = /<!--\s*applies:([\s\S]*?)-->/g
/** The comment closing a step: the only place it may sit. */
const AT_END = /<!--\s*applies:([\s\S]*?)-->\s*$/

export const CONDITION_KINDS = Object.freeze([
  'always',
  'info',
  'edited',
  'exists',
  'grep',
  'present',
  'absent',
])
export const RESOLUTIONS = Object.freeze(['take-kit'])

/** `<glob> <regex>`, as `grep`, `present` and `absent` take them: `{ glob, regex }` or `{ error }`. */
function globAndRegex(kind, rest) {
  const m = rest.match(/^(\S+)\s+(.+)$/)
  if (!m) return { error: `'${kind}' takes a glob, then a regular expression` }
  const glob = m[1]
  if (glob.startsWith('/') || glob.split('/').includes('..')) {
    return { error: `${kind}: '${glob}' is not a relative glob` }
  }
  try {
    new RegExp(m[2], 'm')
  } catch (e) {
    return { error: `${kind}: '${m[2]}' is not a regular expression (${e.message})` }
  }
  return { glob, regex: m[2] }
}

/** A repository path a condition may name: relative, no `..`, no space, no glob. */
function pathProblem(p) {
  if (!p) return 'names no path'
  if (/\s/.test(p)) return `'${p}' has a space`
  if (/[*?[\]{}]/.test(p)) return `'${p}' is a glob (use grep for globs)`
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return `'${p}' is absolute`
  if (p.split('/').some(s => s === '..' || s === '.')) return `'${p}' has a '.' or '..' segment`
  return null
}

/**
 * One condition's source (the text between `applies:` and `-->`) parsed:
 * `{ kind, source, path?, glob?, regex?, resolve?, done? }`, or `{ error }`.
 */
export function parseCondition(source) {
  const text = source.trim()
  const [head, ...clauses] = text.split(';').map(s => s.trim())
  const [kind, ...args] = head.split(/\s+/).filter(Boolean)
  if (!kind) return { error: 'the condition is empty' }
  if (!CONDITION_KINDS.includes(kind)) {
    return { error: `'${kind}' is not a condition (${CONDITION_KINDS.join(', ')})` }
  }
  const out = { kind, source: text }
  if (kind === 'always' || kind === 'info') {
    if (args.length > 0) return { error: `'${kind}' takes nothing after it` }
  } else if (kind === 'edited' || kind === 'exists') {
    if (args.length !== 1) return { error: `'${kind}' takes one path` }
    const problem = pathProblem(args[0])
    if (problem) return { error: `${kind}: ${problem}` }
    out.path = args[0]
  } else {
    // grep|present|absent <glob> <regex>: the regex is everything after the glob, spaces included.
    const g = globAndRegex(kind, head.slice(kind.length).trim())
    if ('error' in g) return g
    out.glob = g.glob
    out.regex = g.regex
  }
  for (const clause of clauses) {
    const d = clause.match(/^done:\s*([\s\S]*)$/)
    if (d) {
      if ('done' in out) return { error: 'done is given twice' }
      if (kind === 'info') return { error: "'done' means nothing on an 'info' step" }
      const g = globAndRegex('done', d[1].trim())
      if ('error' in g) return g
      out.done = g
      continue
    }
    const r = clause.match(/^resolve:\s*(\S+)$/)
    if (!r)
      return { error: `'${clause}' is not a clause (resolve: take-kit, done: <glob> <regex>)` }
    if (!RESOLUTIONS.includes(r[1])) return { error: `'resolve: ${r[1]}' is not a resolution` }
    if ('resolve' in out) return { error: 'resolve is given twice' }
    if (kind !== 'edited' || out.path.endsWith('/')) {
      return { error: `'resolve: ${r[1]}' needs 'edited' of one file` }
    }
    out.resolve = r[1]
  }
  if (out.resolve && out.done) return { error: "'done' and 'resolve: take-kit' do not go together" }
  return out
}

/**
 * A step's text split from its condition: `{ text, condition, error }`. `text` is the step without
 * the comment; `condition` is null when it has none; `error` says why a comment could not be read
 * (then `condition` is null too, and the step is the person's).
 */
export function splitStepCondition(stepText) {
  const all = [...stepText.matchAll(COMMENT)]
  if (all.length === 0) return { text: stepText, condition: null, error: null }
  const text = stepText
    .replace(COMMENT, '')
    .replace(/[ \t]+$/gm, '')
    .trimEnd()
  if (all.length > 1) return { text, condition: null, error: 'a step has one applies comment' }
  if (!AT_END.test(stepText)) {
    return { text, condition: null, error: 'the applies comment must end the step' }
  }
  const condition = parseCondition(all[0][1])
  if ('error' in condition) return { text, condition: null, error: condition.error }
  return { text, condition, error: null }
}

/** A list section's items as the upgrader and the fold read them: a marker opens one. */
export function stepTexts(section) {
  const items = []
  let current = null
  for (const line of (section ?? '').split('\n')) {
    const marker = line.match(/^(?:\d+[.)]|[-*])\s+/)
    if (marker) {
      current = { lines: [line.slice(marker[0].length)] }
      items.push(current)
    } else if (current) current.lines.push(line)
    else if (line.trim() !== '') {
      current = { lines: [line.trim()] }
      items.push(current)
    }
  }
  return items.map(({ lines }) => lines.join('\n').trimEnd())
}

/**
 * How to tell a step's change is in after the upgrade: its `done` clause, else an `absent`
 * condition's own glob and regex (what the app lacked, which the step adds), else null. Never for
 * a `take-kit` step: its text is what to carry back after the kit's file is taken.
 */
export function doneTest(condition) {
  if (!condition || condition.resolve) return null
  if (condition.done) return condition.done
  if (condition.kind === 'absent') return { glob: condition.glob, regex: condition.regex }
  return null
}

/** Every malformed condition of a "How to apply" section, as `step <n>: <why>` sentences. */
export function conditionProblems(howToApply) {
  const out = []
  stepTexts(howToApply).forEach((text, i) => {
    const { error } = splitStepCondition(text)
    if (error) out.push(`step ${i + 1}: ${error}`)
  })
  return out
}
