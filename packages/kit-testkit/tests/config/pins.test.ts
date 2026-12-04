/**
 * The pins writer (`src/internal/pins.ts`) is byte-stable: re-recording answers that did not change
 * leaves the file byte-identical, escapes and layout included, and a changed answer rewrites its
 * own entry and nothing else, laid out as Biome lays the file out.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { pinFile, renderPins } from '../../src/internal/pins'

// As Biome leaves a recorded file: short arrays on one line, a long one opened, objects opened,
// and (in this one) the middle dot written as an escape.
const RECORDED = `{
  "GET /a \\u00b7 admin": {
    "outcome": 200,
    "told": ["invitation_accepted issuer", "member_joined admin"]
  },
  "GET /a \\u00b7 member": [403, "forbidden"],
  "GET /b \\u00b7 owner": {
    "seen": [
      "a long answer that keeps the array open",
      "because together they pass one hundred columns"
    ]
  },
  "GET /c \\u00b7 owner": 201
}
`

/** The lines of `b` that are not at the same place in `a`, both ways. */
function changedLines(a: string, b: string): string[] {
  const x = a.split('\n')
  const y = b.split('\n')
  const out: string[] = []
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if (x[i] !== y[i]) out.push(`${x[i] ?? ''} -> ${y[i] ?? ''}`)
  return out
}

describe('renderPins', () => {
  it('returns the recorded text itself when no answer changed', () => {
    expect(renderPins(RECORDED, JSON.parse(RECORDED))).toBe(RECORDED)
  })

  it('rewrites only the entry whose answer changed, keeping the file’s escapes', () => {
    const answers = { ...JSON.parse(RECORDED), 'GET /a · member': [404, 'not_found'] }
    const next = renderPins(RECORDED, answers)
    expect(changedLines(RECORDED, next)).toEqual([
      '  "GET /a \\u00b7 member": [403, "forbidden"], -> ' +
        '  "GET /a \\u00b7 member": [404, "not_found"],',
    ])
  })

  it('puts a new case at its sorted place and touches nothing else', () => {
    const answers = { ...JSON.parse(RECORDED), 'GET /b · admin': 200 }
    const next = renderPins(RECORDED, answers).split('\n')
    expect(next.filter(l => !RECORDED.split('\n').includes(l))).toEqual([
      '  "GET /b \\u00b7 admin": 200,',
    ])
    expect(next.indexOf('  "GET /b \\u00b7 admin": 200,')).toBe(
      next.indexOf('  "GET /b \\u00b7 owner": {') - 1
    )
  })

  it('lays a fresh file out as Biome does, writing characters as they are', () => {
    const fresh = renderPins(null, JSON.parse(RECORDED))
    expect(fresh).toBe(RECORDED.replaceAll('\\u00b7', '·'))
    expect(renderPins(fresh, JSON.parse(RECORDED))).toBe(fresh)
    expect(renderPins(null, {})).toBe('{}\n')
  })

  it('rewrites a file it cannot read entry by entry whole, in the same layout', () => {
    const compact = JSON.stringify(JSON.parse(RECORDED))
    expect(renderPins(compact, JSON.parse(RECORDED))).toBe(RECORDED.replaceAll('\\u00b7', '·'))
  })
})

describe('pinFile under ROLE_PINS_WRITE=1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pins-'))
  afterEach(() => vi.unstubAllEnvs())

  it('leaves the file byte-identical (and unwritten) when every answer is the recorded one', () => {
    const file = path.join(dir, 'same.json')
    fs.writeFileSync(file, RECORDED)
    const before = fs.statSync(file).mtimeMs
    vi.stubEnv('ROLE_PINS_WRITE', '1')
    const pins = pinFile(dir, 'same')
    for (const [name, answer] of Object.entries(JSON.parse(RECORDED))) pins.check(name, answer)
    pins.save()
    expect(fs.readFileSync(file, 'utf8')).toBe(RECORDED)
    expect(fs.statSync(file).mtimeMs).toBe(before)
  })

  it('writes one changed line for one changed answer', () => {
    const file = path.join(dir, 'changed.json')
    fs.writeFileSync(file, RECORDED)
    vi.stubEnv('ROLE_PINS_WRITE', '1')
    const pins = pinFile(dir, 'changed')
    pins.check('GET /c · owner', 200)
    pins.save()
    expect(changedLines(RECORDED, fs.readFileSync(file, 'utf8'))).toEqual([
      '  "GET /c \\u00b7 owner": 201 ->   "GET /c \\u00b7 owner": 200',
    ])
  })
})
