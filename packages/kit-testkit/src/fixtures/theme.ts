/**
 * The kit's colour rules, for an app's own theme tests: the WCAG contrast pairs and their
 * arithmetic (`pnpm design:lint`'s and the brand step's, from kit-tools' design check) and kit-ui's
 * token fallbacks (`KIT_TOKENS`). An app's `theme.css` is its own, so the test that holds it to
 * these rules runs in the app's gate; the rules stay the kit's, re-exported here so their modules
 * stay kit-internal.
 */
export {
  checkPair,
  checkTheme,
  contrastPairs,
  declarations,
  EQUAL_TOKENS,
  parseColour,
  resolveToken,
  stripComments,
  themeTokens,
  themeTokensByName,
} from '@rocketflare/kit-tools/design/internal/contrast'
export { KIT_TOKENS } from '@rocketflare/kit-ui/styles/internal/tokens'
