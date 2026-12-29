/**
 * How large the upgrade's diff is and what it is made of, for the report: most of a large one is
 * files nobody reviews (old drizzle snapshots, the kit's own packages), and the total alone does not
 * say so. Measured with git against an index of its own, so the app's index is never touched and no
 * new file is stored in the repository.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PARTS = [
  ['snapshots', /(^|\/)migrations\/meta\/\d+_snapshot\.json$/],
  ['kit', /^(packages\/kit-[^/]+\/|docs\/kit-[^/]+\/|pnpm-lock\.yaml$)/],
]

/** `git diff --numstat -z`: a rename is an empty path, then the old and the new one. */
export function readNumstat(output) {
  const fields = output.split('\0')
  const out = []
  for (let i = 0; i < fields.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i])
    if (!m) continue
    let file = m[3]
    if (file === '') {
      file = fields[i + 2] ?? ''
      i += 2
    }
    // A binary file has `-` for both counts.
    out.push({ path: file, added: Number(m[1]) || 0, deleted: Number(m[2]) || 0 })
  }
  return out
}

/** The work tree against HEAD, new files included; `null` when git cannot say. */
export function reviewSize(root) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rf-review-size-'))
  try {
    const git = args =>
      spawnSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_INDEX_FILE: path.join(dir, 'index') },
      })
    if (git(['read-tree', 'HEAD']).status !== 0) return null
    if (git(['add', '--intent-to-add', '.']).status !== 0) return null
    const diff = git(['diff', '--numstat', '-z', '-M', '--no-ext-diff', '--relative', 'HEAD'])
    if (diff.status !== 0) return null
    const zero = () => ({ files: 0, added: 0, deleted: 0 })
    const size = { total: zero(), snapshots: zero(), kit: zero(), rest: zero() }
    for (const f of readNumstat(diff.stdout)) {
      const part = PARTS.find(([, re]) => re.test(f.path))?.[0] ?? 'rest'
      for (const to of [size.total, size[part]]) {
        to.files += 1
        to.added += f.added
        to.deleted += f.deleted
      }
    }
    return size
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const count = s =>
  `${s.files.toLocaleString('en-GB')} file${s.files === 1 ? '' : 's'}, +${s.added.toLocaleString('en-GB')} −${s.deleted.toLocaleString('en-GB')}`

/** The report's lines, the total first; none when nothing was measured. */
export function reviewSizeLines(size) {
  if (!size || size.total.files === 0) return []
  return [
    `- In all: ${count(size.total)} lines`,
    ...(size.snapshots.files ? [`- Drizzle snapshots, generated: ${count(size.snapshots)}`] : []),
    ...(size.kit.files
      ? [`- The kit's packages, their generated documents and the lockfile: ${count(size.kit)}`]
      : []),
    `- **Everything else, the part to review: ${count(size.rest)}**`,
  ]
}
