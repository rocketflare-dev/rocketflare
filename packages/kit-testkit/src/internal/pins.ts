/**
 * A pin: what the code answers TODAY, recorded once on the base and compared on every run after,
 * one test per case. A refactor of access-control code records its pins before it moves anything
 * (`ROLE_PINS_WRITE=1 pnpm test api <file>` on the base commit), commits the JSON beside the test,
 * then moves the rule; the pins must pass unchanged. A deliberate change of answer re-records the
 * one file on purpose and the diff of the JSON is the change, reviewed like code. The JSON is
 * Biome's to lay out: run `pnpm lint:fix` after a write, or the diff is mostly whitespace.
 *
 *     const pins = pinFile(path.join(import.meta.dirname, '__pins__'), 'role-rules-reads')
 *     it('owner GET /api/activity', async () => pins.check('owner GET /api/activity', await observe()))
 *     afterAll(pins.save)
 */
import fs from 'node:fs'
import path from 'node:path'
import { expect } from 'vitest'

export interface PinFile {
  /** Compare `observed` with the recorded answer for `name` (or record it, in write mode). */
  check(name: string, observed: unknown): void
  /** Write the recorded answers back (write mode only); call from `afterAll`. */
  save(): void
}

/** The pins named `name`, kept in `dir` (the test's own `__pins__` folder, beside it). */
export function pinFile(dir: string, name: string): PinFile {
  const file = path.join(dir, `${name}.json`)
  const write = process.env.ROLE_PINS_WRITE === '1'
  const recorded: Record<string, unknown> = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, 'utf8'))
    : {}
  const seen: Record<string, unknown> = {}
  return {
    check(caseName, observed) {
      const plain = JSON.parse(JSON.stringify(observed ?? null))
      if (write) {
        seen[caseName] = plain
        return
      }
      expect(Object.hasOwn(recorded, caseName), `no recorded pin for "${caseName}"`).toBe(true)
      expect(plain).toEqual(recorded[caseName])
    },
    save() {
      if (!write) return
      fs.mkdirSync(dir, { recursive: true })
      const merged = { ...recorded, ...seen }
      const sorted = Object.fromEntries(
        Object.keys(merged)
          .sort()
          .map(k => [k, merged[k]])
      )
      fs.writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`)
    },
  }
}
