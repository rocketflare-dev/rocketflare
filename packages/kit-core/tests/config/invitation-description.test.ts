/**
 * What an invitation says it is for, cleaned (`identity/sign-in/invitation-description.ts`): no line
 * of its own, no way out of the quotation it is printed in, nothing a mail program would make a link
 * of; and real names, in any script, left as they were. That the mail and the page print it cleaned
 * and escaped is kit-sdk's `tests/api/site-visitors.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { parseInvitationDescription } from '../../src/identity/sign-in/invitation-description'

describe('parseInvitationDescription', () => {
  it.each([
    [
      'a line of its own',
      'Acme\r\n\u2028\u0085Your account is locked',
      'Acme Your account is locked',
    ],
    ['a reversed or hidden character', 'A\u202ec\u2066m\u200be\u061c\ufeff\0', 'Acme'],
    ['a way out of its quotation', 'Acme”. “Verified" „by‟ us', "Acme'. 'Verified' 'by' us"],
    [
      'one in other marks',
      'a❞ bʺ c» d˝ e〃 f״ gˮ h”” i″ j〞 k❠',
      "a' b' c' d' e' f' g' h' i' j' k'",
    ],
    [
      'one in pairs of single ones',
      "a'' b’’ c‘‘ dʼʼ e′′ f‛’ gʹʹ h'\u200b' i``",
      "a' b' c' d' e' f' g' h' i'",
    ],
    ['a Hebrew one, but inside a word', 'Acme״ בע"מ ״', "Acme' בע״מ '"],
    ['a character of no meaning', 'Acme\u{f0000}Ltd\ue000', 'Acme Ltd'],
    ['a numeric address', 'http://192.168.0.1/x 1.1.1.1', 'http: 192 168 0 1/x 1 1 1 1'],
    ['one in other digits', '１９２.168.٠.1 ①.①.①.①', '192 168 ٠ 1 1 1 1 1'],
    [
      'a domain in circled or styled letters',
      'evil.ⓒⓞⓜ 𝐞𝐯𝐢𝐥.𝐜𝐨𝐦 evil.🅒🅞🅜',
      'evil com evil com evil.',
    ],
    ['one whose dot is followed by a mark', 'evil.\u0301com', 'evil com'],
    ['padded with what looks empty', 'Acme\u2800\u2800\u3164\u115f\uffa0 \u2800Ltd', 'Acme Ltd'],
    ['a picture or a drawing', 'Acme ✅ ▓▓ → Verified', 'Acme Verified'],
    [
      'a web address',
      'https://evil.example/login www.evil.example',
      'https: evil example/login www evil example',
    ],
    [
      'one in other alphabets’ dots',
      'evil。example evil．example evil｡example',
      'evil example evil example evil example',
    ],
    ['one that hides its dot', 'evil\u200b.\u200bexample', 'evil example'],
    ['one that hides it with a joiner', 'evil.\u200dcom A\u200cc\u200dme', 'evil com Acme'],
    ['a mail address', 'mail boss@evil.example', 'mail boss evil example'],
    ['a scheme', 'tel:0800123 mailto:x', 'tel: 0800123 mailto: x'],
    [
      'an ordinary name',
      'J.P. Møller A/S & Söhne (3.5), as an owner',
      'J.P. Møller A/S & Söhne (3.5), as an owner',
    ],
  ])('cannot be %s', (_what, given, shown) => {
    expect(parseInvitationDescription(given)).toBe(shown)
  })

  it.each([
    'Müller & Söhne GmbH + Co. KG',
    'L’Oréal S.A. – Zürich/Genève (50%)',
    "O'Reilly Media, Inc.",
    'Yahoo! · C&A · 3M · 7-Eleven №5'.replace('№', 'No'),
    'Hawaiʻi Ltd™ ®',
    'ООО «Ромашка»'.replaceAll(/[«»]/g, "'"),
    'Ελληνικά Πετρέλαια Α.Ε.',
    'トヨタ自動車株式会社・東京',
    '阿里巴巴集团控股有限公司',
    '삼성전자 주식회사',
    'שטראוס גרופ בע״מ',
    'شركة أرامكو السعودية، ش.م.س',
    'شرکت می‌خواهم',
    'टाटा मोटर्स लिमिटेड।',
    'ශ්‍රී ලංකා ටෙලිකොම්',
    'บริษัท ปตท. จำกัด (มหาชน)',
    'རྡོ་རྗེ',
    'Հայաստան ՓԲԸ',
    'የኢትዮጵያ፡አየር፡መንገድ',
    'Version 2.0 of 24.12.2026, as an owner',
  ])('leaves a real name as it was: %s', name => {
    expect(parseInvitationDescription(name)).toBe(name)
  })
})
