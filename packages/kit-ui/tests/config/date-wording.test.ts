/**
 * The date vocabulary is the app's to choose (`setDateWording`, called in `ui/kit.ts`), never an
 * edit to `display/format.ts`. Found in an app's replant, whose pages showed every date with its
 * year and a feed's times in the long form. The kit's default is pinned too, so the choice is
 * opt-in: an app that chooses nothing reads as it always did.
 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  formatDate,
  formatDateTime,
  setDateWording,
  timeAgo,
  timeAgoShort,
} from '../../src/display/format'

const now = new Date(2026, 10, 25, 20, 0)
const thisYear = new Date(2026, 10, 25, 18, 32)
const lastYear = new Date(2025, 11, 3, 9, 10)
const threeHoursAgo = () => new Date(Date.now() - 3 * 60 * 60_000 - 60_000)

afterEach(() => setDateWording())

describe('the kit default', () => {
  it('leaves the current year out, and a feed time is the short form', () => {
    expect(formatDate(thisYear, '—', now)).toBe('25 Nov')
    expect(formatDateTime(thisYear, '—', now)).toBe('25 Nov, 18:32')
    expect(formatDate(lastYear, '—', now)).toBe('3 Dec 2025')
    expect(formatDateTime(lastYear, '—', now)).toBe('3 Dec 2025, 09:10')
    expect(timeAgo(threeHoursAgo())).toBe('3h ago')
  })
})

describe('setDateWording', () => {
  it("`year: 'always'` writes the year on every date", () => {
    setDateWording({ year: 'always' })
    expect(formatDate(thisYear, '—', now)).toBe('25 Nov 2026')
    expect(formatDateTime(thisYear, '—', now)).toBe('25 Nov 2026, 18:32')
    expect(formatDate(lastYear, '—', now)).toBe('3 Dec 2025')
  })

  it("`timeAgo: 'long'` is the long form in a feed; a column of times stays short", () => {
    setDateWording({ timeAgo: 'long' })
    const at = threeHoursAgo()
    expect(timeAgo(at)).toBe('about 3 hours ago')
    expect(timeAgoShort(at)).toBe('3h ago')
    expect(timeAgo(null)).toBe('never')
  })

  it('a member left out, or no argument, is the kit default again', () => {
    setDateWording({ year: 'always', timeAgo: 'long' })
    setDateWording({ timeAgo: 'long' })
    expect(formatDate(thisYear, '—', now)).toBe('25 Nov')
    setDateWording()
    expect(timeAgo(threeHoursAgo())).toBe('3h ago')
  })
})
