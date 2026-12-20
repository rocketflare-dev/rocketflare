/**
 * The app's word for an organisation (the tenant), as the kit's screens write it. The app declares
 * it as plain data in its brand (`words` in `src/brand.ts`, read through `createKitUi({ brand })`);
 * absent, it is "organisation". Kit code reads it through `useOrgWords()` (`kit-ui.tsx`) in a
 * component, or `orgWords(brand.words)` where no hook can run (a module's data, a pure function
 * handed the words). Only this word has a seam: the kit's other fixed words do not. The forms are
 * derived in the contracts (`@rocketflare/kit-contracts/branding`), so the server writes the same
 * ones in its emails and messages.
 */
export {
  DEFAULT_ORG_WORDS,
  type KitWords,
  type OrgWords,
  orgWords,
} from '@rocketflare/kit-contracts/branding'
