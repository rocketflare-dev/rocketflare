// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/themes.ts`. Do not edit: it is written from the kit's own file.
/**
 * The themes the app ships, in the switch's order: handed to `createKitUi({ themes })` in
 * `ui/kit.ts`, and written onto `index.html`'s `<html>` in dev and at build (`uiBuildReport` in
 * `vite.config.ts` reads this file), where the no-flash script `public/assets/theme-init.js` reads
 * it. Keep it plain data: Node reads it as it is.
 *
 * App-owned. Each name is a DaisyUI theme in `shared/theme-tokens.css` (`default: true` on the
 * default, `prefersdark: true` on the first dark) and a `[data-theme="<name>"]` block of semantic
 * tokens in `ui/theme.css`; `packages/kit-testkit/checks/config/theme-agreement.test.ts` holds the three to the list. Rename
 * a theme, add one (high contrast) or ship one, here and in those two files.
 */
import type { KitTheme } from '@rocketflare/kit-ui/kit-ui'

export const themes: readonly KitTheme[] = [
  { name: 'rocketflare-light', label: 'light mode', default: true },
  { name: 'rocketflare-dark', label: 'dark mode', dark: true },
]
