// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/csp-sources.ts`. Do not edit: it is written from the kit's own file.
/**
 * The https origins this app adds to the kit's content security policy, by directive — a payment
 * provider's script and frames, a tag manager — sent on every response the Worker answers (never a
 * public site's, which has its own). A unit declares its own as `cspSources` on its definition.
 * Each source is an origin, `https://host[:port]`: a keyword (`'unsafe-inline'`, a nonce, a
 * hash), a wildcard, `data:`, `blob:`, `http:`, a path, or a source two declarations name is
 * refused when the app is built (`createSecurityHeaders`). The SPA shell is answered before the
 * Worker, so add the same origins (and a unit's) to the policy in `src/ui/public/_headers`: the
 * `shell-headers` kit check prints the line. For example:
 *
 *     scriptSrc: ['https://js.payments.example'],
 *     frameSrc: ['https://js.payments.example', 'https://hooks.payments.example'],
 *
 * The app's own file: an upgrade never writes it.
 */
import type { CspSources } from '@rocketflare/kit-core/http/middleware/security-headers'

export const APP_CSP_SOURCES: CspSources = {}
