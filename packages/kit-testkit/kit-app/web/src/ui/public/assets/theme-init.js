// The test kit's fixture app: a snapshot of the kit's `apps/web/src/ui/public/assets/theme-init.js`. Do not edit: it is written from the kit's own file.
// Applies the saved theme before React mounts so there is no flash. It names no theme: the build
// writes the app's list onto `<html>` (`ui/themes.ts`, written by `uiBuildReport` in `vite.config.ts`):
// `data-themes` every name, `data-theme` the default, `data-theme-dark` the theme an OS that
// prefers dark starts on. A saved name outside the list falls back the way `ThemeToggle` does
// (`initialTheme`), so a stale value never desyncs the switch. A file rather than an inline script
// because the Worker's CSP refuses inline script, and app navigations can reach the Worker.
// Set here because a classic script runs before any module: zod otherwise probes `new Function` to
// choose a faster parser, which a strict CSP reports as a violation.
globalThis.__zod_globalConfig = { jitless: true }

;(() => {
  var root = document.documentElement
  var names = (root.getAttribute('data-themes') || '').split(' ')
  var dark = root.getAttribute('data-theme-dark')
  var saved = localStorage.getItem('theme')
  if (!saved || names.indexOf(saved) < 0) {
    saved =
      dark && window.matchMedia?.('(prefers-color-scheme: dark)').matches
        ? dark
        : root.getAttribute('data-theme')
  }
  if (saved) root.setAttribute('data-theme', saved)
})()
