# The style step

For SKILL.md §4, or a whole run with `--brand <file>`. The goal is a look that reads as theirs and passes the
kit's contrast floors (4.5:1 for text, 3:1 for controls, the focus ring and chart series, light and dark).

Contents: [The questions](#the-questions-one-at-a-time) · [What you may take](#what-you-may-take-from-their-brand) ·
[Write `brand.css`](#write-docsdesignbrandcss) · [Nudge until it passes](#nudge-until-it-passes) ·
[Record it](#record-it) · [After the rename](#after-the-rename)

Show them the running app before asking anything. The kit's default is a warm rust hue (35) with quiet
neutrals, IBM Plex Sans, 8px control and 14px panel corners, at comfortable density.

## The questions, one at a time

Recommend, with a reason, each time.

1. **Density.** Comfortable suits most apps; compact suits screens people work in all day
   (`data-density="compact"` on the root element).
2. **Tone.** Quiet lets their data carry the colour. Warmer means a stronger hue, a serif for headings or a
   larger radius, never more state colours or decoration.
3. **Shape.** The radius (`--radius-control`, `--radius-panel`, `--radius-popover`) and the depth
   (`--shadow-panel`, `--shadow-popover`). A panel has a shadow or a border, never both.
4. **Palette.** The simplest brand is one hue, `--brand-hue`. Their own primary, accent or neutrals go on top.
   State colours and the flare keep their hue.
5. **Type.** The sans face, and optionally `--font-heading` for h1 to h3.
6. **The sign-in image.**
   - the kit's rocket in their colours;
   - their own imagery, in place of the SVG in `apps/web/src/ui/brand/LoginArt.tsx`: only artwork they own;
   - no picture: `LOGIN_PANEL_ART = "type"` shows the name and tagline;
   - no panel: `LOGIN_PANEL_ART = "none"`.

   Ask for the tagline too, one line in their words: `app.tagline` in `design.json`.

## What you may take from their brand

- **From**: a pasted image, a website address (read its CSS for the colours it uses), or a brand-guide PDF.
- **Take**: the primary, an accent, whether the neutrals lean warm or cool, and the feel of the type.
- **Never take**: their logo or icon artwork, font files, or a commercial font by name. Find a free equivalent
  and say why it is close. Their real logo goes in later as a setting.

Show what you extracted before writing anything: three to five swatches, the font pairing, and where each came
from.

## Write `docs/design/brand.css`

The same blocks as the two token files (`apps/web/src/shared/theme-tokens.css`, `apps/web/src/ui/theme.css`,
whose header lists every token), holding only what changes:

```css
@theme {
  --brand-hue: 25;                 /* degrees, or a colour whose hue to take: #b45309 */
  --font-sans: "Hanken Grotesk Variable", ui-sans-serif, system-ui, sans-serif;
  --font-heading: "Fraunces Variable", Georgia, serif;   /* optional */
  --radius-control: 6px;
  --radius-panel: 10px;
}
@plugin "daisyui/theme" { name: "any-light"; --color-primary: oklch(0.52 0.15 25); }
[data-theme="any-light"] {
  --rail-active: oklch(0.52 0.15 25);
  --shadow-panel: 0 1px 2px oklch(0.3 0.02 25 / 0.08);
  --series-1: oklch(0.52 0.15 25);
}
[data-theme="any-dark"] { --color-primary: oklch(0.76 0.12 25); }
```

- A block matches by its name's `-light` or `-dark` ending. Write any other theme's blocks by hand.
- `--brand-hue` applies first; every other property lands on top.
- An explicit primary needs its derived tones moved too: `--focus-ring`, `--surface-active`,
  `--tone-primary-*`, `--rail-active`, `--rail-focus-ring`, `--selection-surface`.
- Dark mode is not the light palette inverted: pick a lighter tone of the same hue.

## Nudge until it passes

```bash
pnpm design:docs --contrast
```

To fix a pair, move the tone's lightness and keep the hue. A brand colour too light for white text usually
needs a darker shade for buttons and links. Show a before and after for every tone you moved:

| Token | Their colour | Adjusted | Why |
|---|---|---|---|

A pair below its floor is a warning in an app, so leaving one is their choice: tell them which, and by how
much. A missing or unreadable token fails. Then render the pages (SKILL.md §7): that is when they say yes.

## Record it

- `docs/design/06-brand.md`: what it was borrowed from, the palette before and after, fonts, density, tone,
  shape, the sign-in image, the tagline, and what is left for later.
- `docs/design/DESIGN.md`: the same decisions as short rules for a builder.

## After the rename

Colours and type reach the app only at the rename (`/rf-adapt`), after sign-off. In an app already renamed:

- A new `brand.css`: `pnpm design:docs --apply-brand`, then `pnpm test ui`.
- A font the app does not load needs its `@fontsource-variable/*` package and an import in
  `apps/web/src/ui/main.tsx` (the command prints both), or the app renders in the fallback face.
- A kit release with a new default look, only when they ask: `pnpm design:docs --adopt-default-look` takes it
  and re-applies `brand.css`; `pnpm design:docs --add-missing-tokens` keeps their look and adds only the tokens
  it lacks.
- The tagline, the panel and the logo are `[vars]` in both wrangler tomls, never a second rename.
