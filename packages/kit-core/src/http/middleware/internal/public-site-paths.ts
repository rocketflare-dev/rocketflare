/** The paths the kit answers itself on a public site host with visitors (`../public-site-auth.ts`). */

/** Everything beneath it is the kit's; a site's router and forms have no path there. */
export const SITE_AUTH_PREFIX = '/__auth/'

export const SITE_AUTH_PATHS = {
  request: '/__auth/request',
  confirm: '/__auth/confirm',
  logout: '/__auth/logout',
} as const
