/**
 * The theme tokens the kit's UI reads, each with the fallback it takes when the app's theme does
 * not declare it. The app declares them per theme in `ui/theme.css`; `styles/kit.css` opens
 * with a zero-specificity `:where(:root)` block holding exactly these fallbacks, so any
 * `[data-theme]` block wins over them, and a token a theme leaves out degrades to its fallback
 * instead of breaking the page.
 *
 * Every fallback is built from DaisyUI's colour variables (`--color-base-*`, `--color-primary`,
 * `--color-neutral`…), which the DaisyUI themes in `shared/theme-tokens.css` declare: never a
 * colour literal, so the kit's stylesheet carries no look of its own. Over the default DaisyUI
 * themes the fallbacks alone meet the same contrast floors as the default look.
 *
 * Three things are kept in step: the `:where(:root)` block is exactly this list (kit-ui's
 * `tests/config/kit-tokens.test.ts`), every token the kit's stylesheet and its components read is
 * here (or is DaisyUI's, Tailwind's, the stylesheet's own or the app's brand tokens), and the app's
 * `theme.css` declares every one in each theme (the test kit's `kit-tokens` check). A new token the
 * kit reads goes here, in that block, and in `theme.css`.
 */
export const KIT_TOKENS: Readonly<Record<`--${string}`, string>> = Object.freeze({
  '--surface-app': 'var(--color-base-200)',
  '--surface-nav': 'var(--color-base-100)',
  '--surface-header': 'var(--color-base-200)',
  '--surface-panel': 'var(--color-base-100)',
  '--surface-raised': 'var(--color-base-100)',
  '--surface-inset': 'var(--color-base-200)',
  '--surface-hover': 'var(--color-base-200)',
  '--surface-nav-hover': 'var(--color-base-200)',
  '--surface-active': 'color-mix(in oklch, var(--color-primary) 10%, var(--color-base-100))',
  '--border-subtle': 'color-mix(in oklch, var(--color-base-content) 10%, var(--color-base-100))',
  '--border-default': 'var(--color-base-300)',
  '--border-strong': 'color-mix(in oklch, var(--color-base-content) 35%, var(--color-base-100))',
  '--border-control': 'color-mix(in oklch, var(--color-base-content) 55%, var(--color-base-100))',
  '--text-primary': 'var(--color-base-content)',
  // `--color-secondary`, because DaisyUI's `text-secondary` utility reads it and must agree.
  '--text-secondary': 'var(--color-secondary)',
  '--text-muted': 'color-mix(in oklch, var(--color-base-content) 75%, var(--color-base-100))',
  '--rail-surface': 'var(--color-neutral)',
  '--rail-border': 'color-mix(in oklch, var(--color-neutral-content) 15%, var(--color-neutral))',
  '--rail-text': 'var(--color-neutral-content)',
  '--rail-text-muted':
    'color-mix(in oklch, var(--color-neutral-content) 80%, var(--color-neutral))',
  '--rail-hover': 'color-mix(in oklch, var(--color-neutral-content) 8%, var(--color-neutral))',
  '--rail-active': 'var(--color-primary)',
  '--rail-active-text': 'var(--color-primary-content)',
  '--rail-focus-ring': 'var(--color-neutral-content)',
  // Five colours that differ from each other in any DaisyUI theme.
  '--series-1': 'var(--color-primary)',
  '--series-2': 'var(--color-accent)',
  '--series-3': 'var(--color-info)',
  '--series-4': 'var(--color-success)',
  '--series-5': 'var(--color-warning)',
  // Mixed in sRGB so it keeps the warning colour's own gold at every brand hue: in oklch the mix
  // took half the brand hue's turn, and at blue brand hues fell below 3:1 on the rail.
  '--flare': 'color-mix(in srgb, var(--color-warning) 40%, var(--color-neutral-content))',
  '--focus-ring': 'var(--color-primary)',
  '--selection-surface': 'color-mix(in oklch, var(--color-primary) 20%, var(--color-base-100))',
  '--surface-bubble': 'var(--color-base-200)',
  '--selection-bubble': 'color-mix(in oklch, var(--color-primary) 30%, var(--color-base-100))',
  '--overlay': 'color-mix(in srgb, var(--color-neutral) 40%, transparent)',
  '--shadow-panel': 'none',
  '--shadow-popover': '0 12px 32px -10px color-mix(in srgb, var(--color-neutral) 24%, transparent)',
  '--tone-primary-surface': 'color-mix(in oklch, var(--color-primary) 5%, var(--color-base-100))',
  '--tone-primary-border': 'color-mix(in oklch, var(--color-primary) 40%, var(--color-base-100))',
  '--tone-info-surface': 'color-mix(in oklch, var(--color-info) 5%, var(--color-base-100))',
  '--tone-info-border': 'color-mix(in oklch, var(--color-info) 40%, var(--color-base-100))',
  '--tone-success-surface': 'color-mix(in oklch, var(--color-success) 5%, var(--color-base-100))',
  '--tone-success-border': 'color-mix(in oklch, var(--color-success) 40%, var(--color-base-100))',
  '--tone-warning-surface': 'color-mix(in oklch, var(--color-warning) 5%, var(--color-base-100))',
  '--tone-warning-border': 'color-mix(in oklch, var(--color-warning) 40%, var(--color-base-100))',
  '--tone-error-surface': 'color-mix(in oklch, var(--color-error) 5%, var(--color-base-100))',
  '--tone-error-border': 'color-mix(in oklch, var(--color-error) 40%, var(--color-base-100))',
})
