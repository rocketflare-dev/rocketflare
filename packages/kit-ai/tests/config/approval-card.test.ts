/** What a person is shown before they approve: a card's bounds and characters, and redaction. */
import {
  approvalCardSchema,
  APPROVAL_CARD_LIMITS as MAX,
} from '@rocketflare/kit-contracts/ai/internal/approval-card'
import { describe, expect, it } from 'vitest'
import { plainText } from '../../src/chat/internal/approval-card'
import { approvalFields } from '../../src/chat/internal/approvals'
import { redactForReader, redactSecrets } from '../../src/models/internal/errors'

const fits = (over: object) =>
  approvalCardSchema.safeParse({ title: 'T', undo: false, ...over }).success
const row = (value: unknown) => ({ rows: [{ label: 'L', value }] })

describe('a card’s bounds', () => {
  it('takes one at each limit and refuses one over it, cutting nothing', () => {
    const x = (n: number) => 'x'.repeat(n)
    const cases: [(n: number) => object, number][] = [
      [n => ({ title: x(n) }), MAX.title],
      [n => ({ confirmLabel: x(n) }), MAX.confirmLabel],
      [n => ({ undo: x(n) }), MAX.text],
      [n => row(x(n)), MAX.text],
      [n => row([x(n)]), MAX.text],
      [n => row(Array(n).fill('')), MAX.entries],
      [n => ({ rows: [{ label: x(n), value: '' }] }), MAX.label],
      [n => ({ rows: [{ label: 'L', before: null, after: x(n) }] }), MAX.text],
      [n => ({ rows: Array(n).fill({ label: 'L', value: '' }) }), MAX.rows],
      [n => ({ warnings: Array(n).fill('w') }), MAX.warnings],
      [n => row([...Array(6).fill(x(1_900)), x(n - 6 * 1_900 - 2)]), MAX.total],
    ]
    for (const [make, max] of cases) {
      expect(fits(make(max)), `${max}`).toBe(true)
      expect(fits(make(max + 1)), `${max} + 1`).toBe(false)
    }
  })

  it('refuses a card with no title, no word on undoing it, or a part it does not know', () => {
    expect(fits({})).toBe(true)
    expect(fits({ title: ' ' })).toBe(false)
    expect(fits({ undo: undefined })).toBe(false)
    expect(fits({ undo: true })).toBe(false)
    expect(fits({ link: 'https://example.test' })).toBe(false)
    expect(fits({ rows: [{ label: 'L', value: 'a', before: 'b' }] })).toBe(false)
  })
})

describe('plainText', () => {
  it('makes what cannot be seen visible, and leaves writing alone', () => {
    expect(plainText('a\u0000b\u202ec\u2066d\u200be\u00adf\ufeffg\u3164')).toBe(
      'a\ufffdb\ufffdc\ufffdd\ufffde\ufffdf\ufffdg\ufffd'
    )
    expect(plainText('pay\u200dpal \u200c')).toBe('pay\ufffdpal \ufffd')
    expect(plainText('half \ud83d')).toBe('half \ufffd')
    expect(plainText('one\r\ntwo\rthree\u2028four\tfive')).toBe('one\ntwo\nthree\nfour five')
    for (const text of ['👩‍💻', 'می‌خواهم', 'עברית', 'café “q”', '日本語']) {
      expect(plainText(text)).toBe(text)
    }
  })
})

describe('redactForReader', () => {
  it('keeps a long name made of words', () => {
    for (const slug of [
      'spring-price-list-for-partners-2026',
      'how-to-set-up-your-account-in-10-minutes',
      'a-guide-to-the-new-returns-policy-for-shops',
    ]) {
      expect(redactForReader(`/${slug} now`)).toBe(`/${slug} now`)
      expect(redactSecrets(slug)).toBe('[redacted]')
    }
    expect(approvalFields({ slug: 'spring-price-list-for-partners-2026' }).fields[0]?.value).toBe(
      'spring-price-list-for-partners-2026'
    )
  })

  it('hides everything a key looks like', () => {
    const fake = [
      'sk-notasecret-notasecret-notasecret-words',
      'notasecretNOTASECRETnotasecretNOTASECRET',
      'a3f1c2d4-e5b6-4789-8abc-def012345678',
      '0123456789abcdef0123456789abcdef',
      'fake_key_with_underscores_and_no_hyphen',
      'abcd-efgh-ijkl-mnop-qrst-uvwx-yzab-cdef',
      'xkqz-bvn-wrtplkjhg-mnbvcxz-qwrtpsd-fghjkl',
      'notasecretnotasecretnotasecretnotasecret',
      'notasecret-4f9a-notasecret-88c1-notasecret',
      // Each breaks one rule alone: parts of one length, one nobody could say, numbers, two parts.
      'babo-cedi-fogu-hijo-kalu-meno-pira-tuvo',
      'aqwrtpsdf-bnmzxcvbe-okjhgfdsw-notasecret',
      'code-1234-5678-9012-3456-fake-value',
      'notasecretnotasecret-notasecretfake',
    ]
    for (const key of fake) expect(redactForReader(key), key).toBe('[redacted]')
  })

  it('hides a random key of the alphabets keys are made of, hyphens and all', () => {
    const alphabets = [
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_',
      'abcdefghijklmnopqrstuvwxyz0123456789-',
    ]
    // A fixed sequence, so a failure repeats.
    let seed = 7
    const next = (n: number) => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    let kept = 0
    for (const alphabet of alphabets) {
      for (let i = 0; i < 5_000; i++) {
        const key = `k${Array.from({ length: 38 }, () => alphabet[next(alphabet.length)]).join('')}k`
        if (redactForReader(key) === key) kept++
      }
    }
    expect(kept).toBe(0)
  })
})
