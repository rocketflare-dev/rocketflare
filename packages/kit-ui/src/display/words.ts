/**
 * The app's word for an organisation (the tenant), as the kit's screens write it. The app declares
 * it as plain data in its brand (`words` in `src/brand.ts`, read through `createKitUi({ brand })`);
 * absent, it is "organisation". Kit code reads it through `useOrgWords()` (`kit-ui.tsx`) in a
 * component, or `orgWords(brand.words)` where no hook can run (a module's data, a pure function
 * handed the words). Only this word has a seam: the kit's other fixed words do not.
 */

/** What an app declares: the word in lower case, singular and plural. */
export interface KitWords {
  readonly organisation?: string
  readonly organisations?: string
}

/** Every form a screen writes, derived from the declared pair. */
export interface OrgWords {
  /** "organisation" */
  readonly organisation: string
  /** "organisations" */
  readonly organisations: string
  /** "Organisation", for a title or the start of a sentence. */
  readonly Organisation: string
  /** "Organisations" */
  readonly Organisations: string
  /** "an organisation", "a household": the article by the word's first letter. */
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
