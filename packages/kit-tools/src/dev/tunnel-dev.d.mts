/**
 * Hand-written types for `tunnel-dev.mjs` (the workspace has no `allowJs`). Keep in step with the
 * exports there.
 */
export const TUNNEL_ENV: 'tunnel'
export const TUNNEL_DEV_VARS: '.dev.vars.tunnel'
export function tunnelDevVarsText(devVarsText: string | undefined, publicUrl: string): string
export function tunnelDevEnv(): { CLOUDFLARE_ENV: 'tunnel' }
