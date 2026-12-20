import { z } from 'zod'

const LOGIN_PANEL_ARTS = ['rocket', 'type', 'none'] as const
export type LoginPanelArt = (typeof LOGIN_PANEL_ARTS)[number]
export const loginPanelArtSchema = z.enum(LOGIN_PANEL_ARTS)

/** The same limit `designTagline` in `packages/kit-tools/src/setup/internal/rename-lib.mjs` holds `app.tagline` to. */
const TAGLINE_MAX_LENGTH = 160

export const taglineSchema = z
  .string()
  .trim()
  .min(1)
  .max(TAGLINE_MAX_LENGTH)
  .refine(value => !/[\r\n]/.test(value), 'must be a single line')

/** `https:` or a root-relative path only: the value becomes an `<img src>` and an icon `href`. */
function isBrandAssetUrl(value: string): boolean {
  if (/[\s\\]/.test(value)) return false
  if (value.startsWith('/')) return !value.startsWith('//')
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

export const brandAssetUrlSchema = z
  .string()
  .trim()
  .refine(
    isBrandAssetUrl,
    'must be an https:// URL or a root-relative path such as /brand/logo.svg'
  )

/** The branding `GET /api/health` carries; an absent field means the bundled fallback. */
export const brandingSchema = z.object({
  name: z.string().min(1),
  tagline: taglineSchema.optional(),
  loginPanelArt: loginPanelArtSchema.optional(),
  logoUrl: brandAssetUrlSchema.optional(),
  faviconUrl: brandAssetUrlSchema.optional(),
})
export type Branding = z.infer<typeof brandingSchema>

// ---- The app's word for an organisation ---------------------------------------------------------
//
// What the app calls an organisation (the tenant): `words` in its brand (`apps/web/src/brand.ts`).
// The screens read it through kit-ui's `useOrgWords()`; the server through kit-core's
// `orgWordsOf(cfg)` (the `ORG_WORD` / `ORG_WORDS` config keys the brand defaults), in its emails
// and in the person-facing message of every error it answers.

/** What an app declares: the word in lower case, singular and plural. */
export interface KitWords {
  readonly organisation?: string
  readonly organisations?: string
}

/** Every form a screen, an email or a message writes, derived from the declared pair. */
export interface OrgWords {
  /** "organisation" */
  readonly organisation: string
  /** "organisations" */
  readonly organisations: string
  /** "Organisation", for a title or the start of a sentence. */
  readonly Organisation: string
  /** "Organisations" */
  readonly Organisations: string
  /** "an organisation", "a project": the article by the word's first letter. */
  readonly anOrganisation: string
}

const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** The forms of the app's word; "organisation" when it declares none. */
export function orgWords(words?: KitWords): OrgWords {
  const organisation = words?.organisation?.trim() || 'organisation'
  const organisations = words?.organisations?.trim() || `${organisation}s`
  return Object.freeze({
    organisation,
    organisations,
    Organisation: capitalise(organisation),
    Organisations: capitalise(organisations),
    anOrganisation: `${/^[aeiou]/i.test(organisation) ? 'an' : 'a'} ${organisation}`,
  })
}

/** The kit's own words, for a pure function whose caller hands none. */
export const DEFAULT_ORG_WORDS: OrgWords = orgWords()

const ORG_WORD_PATTERN = /\b(?:(an|An) )?(o|O)rganisation(s?)\b/g

/**
 * `text` with the kit's word for an organisation put in the app's: "an organisation" becomes
 * "a project", "Organisations" becomes "Projects". The text itself when the words are the kit's.
 * For the kit's own fixed sentences (a message, an email line), never for a value a person typed.
 */
export function inOrgWords(text: string, words: OrgWords): string {
  if (words.organisation === 'organisation' && words.organisations === 'organisations') return text
  return text.replace(
    ORG_WORD_PATTERN,
    (_match, article?: string, initial?: string, plural?: string) => {
      const upper = initial === 'O'
      const word = plural
        ? upper
          ? words.Organisations
          : words.organisations
        : upper
          ? words.Organisation
          : words.organisation
      if (!article) return word
      const anWord = words.anOrganisation
      return article === 'An' ? capitalise(anWord) : anWord
    }
  )
}
