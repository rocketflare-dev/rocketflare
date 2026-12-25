/** What a person is shown before they approve: a card's bounds and characters, and redaction. */
import {
  approvalCardSchema,
  APPROVAL_CARD_LIMITS as MAX,
} from '@rocketflare/kit-contracts/ai/internal/approval-card'
import { BadRequestError } from '@rocketflare/kit-core/http/errors'
import { describe, expect, it } from 'vitest'
import {
  cardRefusal,
  makeApprovalCard,
  plainText,
  sameApprovalState,
} from '../../src/chat/internal/approval-card'
import { approvalFields } from '../../src/chat/internal/approvals'
import { redactForReader, redactSecrets } from '../../src/models/internal/errors'
import type { Tool } from '../../src/tool-loop/agent-loop'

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

const tool = (approvalCard: () => unknown) => ({ name: 'demo', approvalCard }) as never as Tool
const made = (over: object) =>
  makeApprovalCard(
    tool(() => ({ title: 'T', undo: false, ...over })),
    {}
  )

describe('makeApprovalCard', () => {
  it('takes a state that is plain JSON or dates, and refuses one JSON would blur', async () => {
    class Page {
      constructor(readonly id = 1) {}
    }
    const loop: Record<string, unknown> = {}
    loop.self = loop
    const odd = [
      new Set([1]),
      new Map([[1, 2]]),
      new Page(),
      new Error('one'),
      Number.NaN,
      Number.POSITIVE_INFINITY,
      new Date('never'),
      Symbol('s'),
      10n,
      () => 1,
      { [Symbol('s')]: 1 },
      [undefined],
      Array(1),
      loop,
    ]
    for (const [i, state] of odd.entries()) {
      await expect(made({ state }), `${i}`).rejects.toThrow('not plain JSON')
      await expect(made({ state: { deep: [state] } }), `${i} deep`).rejects.toThrow('state.deep[0]')
    }
    const digest = async (state: unknown) => (await made({ state }))?.stateDigest
    const plain = [null, 0, '', false, [], {}, [null], { a: 1 }, { a: 2 }, new Date(0), new Date(1)]
    expect(new Set(await Promise.all(plain.map(digest))).size).toBe(plain.length)
    expect(await digest({ a: 1, b: undefined })).toBe(await digest({ a: 1 }))
  })

  it('keeps a copy of the state, not the tool’s own object', async () => {
    const state = { version: 1, held: [{ id: 'a' }] }
    const card = await made({ state })
    state.version = 2
    state.held.push({ id: 'b' })
    expect(card?.state).toEqual({ version: 1, held: [{ id: 'a' }] })
  })

  it('gives up on a card that never comes, and on a chat that was stopped', async () => {
    const never = tool(() => new Promise(() => {}))
    await expect(makeApprovalCard(never, {}, { ms: 5 })).rejects.toThrow('too long')
    const stop = new AbortController()
    const waiting = makeApprovalCard(never, {}, { signal: stop.signal })
    stop.abort()
    await expect(waiting).rejects.toThrow('stopped')
  })

  it('takes an empty list, and keeps every text on one line that is drawn on one', async () => {
    const one = await made({
      title: 'Publish?\nSeen by: staff',
      confirmLabel: 'Yes\n\nNo',
      rows: [{ label: 'Seen by\nNow', value: [] }],
    })
    expect(one?.card).toEqual({
      title: 'Publish? Seen by: staff',
      confirmLabel: 'Yes No',
      rows: [{ label: 'Seen by Now', value: [] }],
      undo: false,
    })
  })

  it('says when it changed what a text would show', async () => {
    expect((await made(row('a\nb')))?.card.altered).toBeUndefined()
    expect((await made(row(['a', 'b\u200b'])))?.card.altered).toBe(true)
  })
})

describe('sameApprovalState', () => {
  it('compares as JSON, and never says yes to nothing or to what JSON would blur', () => {
    const at = new Date(0)
    expect(sameApprovalState({ a: 1, at: at.toISOString() }, { at, a: 1 })).toBe(true)
    expect(sameApprovalState(null, null)).toBe(true)
    expect(sameApprovalState({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameApprovalState([1, 2], [2, 1])).toBe(false)
    expect(sameApprovalState(undefined, null)).toBe(false)
    expect(sameApprovalState(undefined, undefined as never)).toBe(false)
    expect(sameApprovalState({}, new Set([1]) as never)).toBe(false)
    expect(sameApprovalState([null], [undefined] as never)).toBe(false)
  })
})

describe('cardRefusal', () => {
  it('passes on the words of an ApiError only', () => {
    const said = (err: unknown) => cardRefusal({ name: 'demo' }, err)
    expect(said(new BadRequestError('Say which one.'))).toBe('Say which one.')
    for (const err of [
      new Error('at internal-host'),
      new TypeError('x of undefined'),
      'text',
      null,
    ]) {
      expect(said(err)).toBe('demo could not work out what it would do.')
    }
  })
})

describe('plainText', () => {
  const drawn = (value: string) => plainText(value).text

  it('leaves writing alone', () => {
    const writing = [
      '👩‍💻 👨‍👩‍👧‍👦 🏳️‍🌈 👍🏽 ❤️ 1️⃣ 🇫🇷 🏴󠁧󠁢󠁥󠁮󠁧󠁿 ☎︎',
      'می‌خواهم',
      'क्‍ष',
      'עברית שָׁלוֹם',
      'café “q” Vie\u0323\u0302t',
      '日本語',
      'one\ntwo\n\nthree\n    four',
    ]
    for (const text of writing) expect(plainText(text)).toEqual({ text, altered: false })
    expect(plainText('10\u00a0€\u3000a\tb\r\nc\u2028d')).toEqual({
      text: '10 € a b\nc\nd',
      altered: false,
    })
  })

  it('marks what cannot be seen where it stood', () => {
    const hidden = '\u0000\u202e\u2066\u200b\u00ad\ufeff\u3164\u034f\u115f\u17b4\u180e\u2800\ufe0f'
    for (const char of [...hidden, '\u{E0041}', '\u{E0100}', '\ud83d']) {
      expect(plainText(`a${char}b`), char.codePointAt(0)?.toString(16)).toEqual({
        text: 'a\ufffdb',
        altered: true,
      })
    }
    expect(drawn('pay\u200dpal \u200c')).toBe('pay\ufffdpal \ufffd')
    expect(drawn('é\u200dé')).toBe('é\ufffdé')
    expect(drawn('\u0645\u200c\u200c\u0645')).toBe('\u0645\ufffd\ufffd\u0645')
    expect(drawn(`a${'\u200d'.repeat(50)}b`)).toBe('a\ufffd[50 hidden characters]b')
    // A flag of our own spelling hides a word.
    expect(drawn('🏴\u{E0068}\u{E0069}\u{E007F}')).toBe('🏴\ufffd\ufffd\ufffd')
    expect(drawn(`e${'\u0301'.repeat(40)}`)).toBe(
      `e${'\u0301'.repeat(4)}\ufffd[36 hidden characters]`
    )
  })

  it('marks what would push the rest out of sight', () => {
    expect(drawn(`a${'\n'.repeat(300)}b`)).toBe('a\n[299 empty lines]\nb')
    expect(drawn(`a${'\n\u00a0\u2003'.repeat(300)}b`)).toBe('a\n[299 empty lines]\n  b')
    expect(drawn(`a${'\u2003'.repeat(60)}b`)).toBe('a [60 spaces] b')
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
