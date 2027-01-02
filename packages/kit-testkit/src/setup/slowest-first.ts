import fs from 'node:fs'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

/**
 * Without the times of an earlier run, as in CI, Vitest starts the largest files first. A small file that
 * takes many seconds then starts among the last, and the run waits for it alone. One that says this in its
 * first three lines starts before all others:
 *
 *     // @vitest-first
 *
 * For a file that works in its own process. One that starts many at once takes the processors from what
 * runs beside the tests, such as the type check.
 */
export const FIRST_MARKER = '// @vitest-first'

export function isMarkedFirst(source: string): boolean {
  return source.split('\n', 3).some(line => line.trim() === FIRST_MARKER)
}

export class SlowestFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files)
    const first = new Set(sorted.filter(f => isMarkedFirst(fs.readFileSync(f.moduleId, 'utf8'))))
    return [...first, ...sorted.filter(f => !first.has(f))]
  }
}
