// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/brand/index.ts`. Do not edit: it is written from the kit's own file.
/**
 * The app's brand, as the kit's UI reads it (`createKitUi({ brand })` in `ui/kit.ts`, then
 * `useBrand()`): the name, tagline and dev-account domain from `src/brand.ts`, the mark and the
 * sign-in panel's drawing from this folder, and the panel's default layout. The app's own files:
 * a rebrand edits them, never the kit's components.
 *
 * Each value is a FALLBACK. The deployment's `[vars]` win once `GET /api/health` answers:
 * `APP_NAME` over `name`, `APP_TAGLINE` over `tagline`, `LOGIN_PANEL_ART` over `loginPanelArt`,
 * `APP_LOGO_URL` over `Mark`. `loginPanelArt` is what the sign-in page's right-hand panel shows:
 *
 * - `'rocket'`: the drawing, `LoginArt` (`./LoginArt.tsx`), coloured from the rail and flare
 *   tokens, so it follows a new palette until someone replaces it.
 * - `'type'`: the app's name and `tagline` set large on the panel, no picture.
 * - `'none'`: no panel at all, the form alone, centred. The choice for an app with no artwork.
 *
 * `AuthFrame` replaces the frame every page outside the shell draws in (sign-in, invitation,
 * pending…): a component taking `AuthCardProps`, which may draw the kit's `KitAuthFrame` inside
 * its own. `authHeaderTagline: true` shows the tagline beside the name in the kit frame's header,
 * and `AuthBrand` (`{ name, size }`) draws the mark and name in that header (the name's own
 * letter-spacing, a wordmark); `NavBrand` (`{ collapsed, name }`) does the same for the side nav.
 */

import type { KitBrand } from '@rocketflare/kit-ui/kit-ui'
import { BRAND } from '../../brand'
import { BrandMark } from './BrandMark'
import { LoginArt } from './LoginArt'

export const brand: KitBrand = {
  ...BRAND,
  loginPanelArt: 'rocket',
  Mark: BrandMark,
  LoginArt,
}
