/**
 * Auth contracts: the public user, `/auth/session`'s response (the UI's whole
 * bootstrap — who am I, which org, what may I do, which features are on, which modes the server
 * runs), `/auth/methods`, and the login/tenant-switch request bodies.
 */
import { z } from 'zod'
import { isSameOriginPath } from '../paths'
import { packedRulesSchema } from '../registry/permissions'
import { heldRoleSchema } from '../registry/roles'
import { sessionAccessRequestSchema } from './access-requests'

export const userSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  isGlobalAdmin: z.boolean(),
  emailVerifiedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
})
export type User = z.infer<typeof userSchema>

/** A tenant as seen from one user's membership — what the org switcher lists. */
const tenantSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  role: heldRoleSchema,
})
export type TenantSummary = z.infer<typeof tenantSummarySchema>

const tenancyModeSchema = z.enum(['multi', 'single'])
export type TenancyMode = z.infer<typeof tenancyModeSchema>

const signupModeSchema = z.enum(['open', 'invite_only', 'approval'])
export type SignupMode = z.infer<typeof signupModeSchema>

export const sessionResponseSchema = z.object({
  user: userSchema,
  /** The active tenant, or null when the user belongs to none (see `accessRequest`). */
  tenant: tenantSummarySchema.nullable(),
  tenants: z.array(tenantSummarySchema),
  /** CASL rules for the active tenant, packed (`packRules`); `unpackRules` on the client. */
  permissions: packedRulesSchema,
  /** Feature flags on for this tenant → `can('access', 'Feature:<name>')`. */
  features: z.array(z.string()),
  /**
   * Features the platform has on here and the organisation's own admins turned off: their settings
   * page still shows. Absent from an older server: none.
   */
  featuresOptedOut: z.array(z.string()).optional(),
  /**
   * The units (app domains and plugins) this person may open in the active tenant — every
   * installed one unless an admin restricted it to groups or turned it off. The UI hides a unit's
   * nav, routes and links when its id is missing; the server refuses the same doors. Absent from
   * an older server: every unit is open.
   */
  domains: z.array(z.string()).optional(),
  accessRequest: sessionAccessRequestSchema.nullable(),
  /**
   * Present only when the organisation this session had selected is suspended: `tenant` is then
   * null and `permissions` empty, and the UI offers the person's other memberships (`tenants`) —
   * `POST /auth/select-tenant` to an active one works, every tenant route answers 403
   * `tenant_suspended` until they switch.
   */
  suspendedTenant: tenantSummarySchema.optional(),
  tenancyMode: tenancyModeSchema,
  signupMode: signupModeSchema,
  /**
   * Whether `POST /api/tenants` would let this person create an organisation: false in single mode,
   * under IdP-managed tenancy, and while their access request is pending or rejected. The UI hides
   * "Create organisation" when false; the route enforces the same rule.
   */
  canCreateTenant: z.boolean(),
  /** `RELEASE_VERSION` — lets the UI prompt for a reload after a deploy. */
  version: z.string(),
})
export type SessionResponse = z.infer<typeof sessionResponseSchema>

/** `oidc` is the one generic OpenID Connect issuer a deployment may configure (`OIDC_ISSUER`). */
export const oauthProviderNameSchema = z.enum(['google', 'microsoft', 'oidc'])
export type OAuthProviderName = z.infer<typeof oauthProviderNameSchema>

/**
 * A sign-in method an installed plugin contributes (`ServerPlugin.loginMethods`) — an SSO
 * connection the kit knows nothing about. The login page renders a button that NAVIGATES (full
 * page) to `startPath`, which is always under `/api/hooks/<plugin id>/`: the plugin's own public
 * route starts its flow and finishes it with `identity.signIn`. `askEmail` puts an email field in
 * front of the button and sends it as `?email=` (home-realm discovery: the plugin picks the
 * connection from the domain).
 */
const pluginLoginMethodSchema = z.object({
  /** `<plugin id>:<method id>` on the wire, so two plugins' methods never share a key. */
  id: z.string().min(1).max(120),
  label: z.string().min(1).max(80),
  startPath: z.string().regex(/^\/api\/hooks\/[a-z][a-z0-9-]*\/[^?#]*$/),
  askEmail: z.boolean().optional(),
  /**
   * The login page's copy for the `?error=<code>` codes this method's routes redirect with. Every
   * code is `<plugin id>.<name>` (the host drops a method declaring any other), so a plugin can
   * never restyle a kit code; the page shows this server-sent text, never text from the URL.
   */
  errors: z.record(z.string(), z.string().min(1).max(300)).optional(),
})
export type PluginLoginMethod = z.infer<typeof pluginLoginMethodSchema>

/** Which login methods the server has configured — drives the login page. */
export const authMethodsSchema = z.object({
  magicLink: z.boolean(),
  providers: z.array(oauthProviderNameSchema),
  /** `APP_ENV !== 'production'` only; the route 404s otherwise. */
  devLogin: z.boolean(),
  /** Present only when an OIDC issuer is configured: the button text (`OIDC_LABEL`). */
  oidc: z.object({ label: z.string() }).optional(),
  /**
   * `AUTH_OIDC_ONLY`: the login page shows only the SSO button (a click, never an automatic
   * redirect) and HIDES every other method.
   * Hides, not disables — the magic-link endpoint stays live for invitations and guests.
   */
  oidcOnly: z.boolean().optional(),
  /**
   * Present only when an installed plugin contributes a method. Shown even under `oidcOnly`: a
   * plugin's method is single sign-on too, and `AUTH_OIDC_ONLY` hides the kit's NON-SSO methods.
   */
  pluginMethods: z.array(pluginLoginMethodSchema).optional(),
  /**
   * Present only when `ALLOWED_EMAIL_DOMAINS` is set: the domains that may sign in, so the login
   * page can ask for an address in one before sending a link that never arrives. A hint, not the
   * control: the server refuses another domain at every sign-in path whatever the page does.
   */
  allowedEmailDomains: z.array(z.string()).optional(),
})
export type AuthMethods = z.infer<typeof authMethodsSchema>

/**
 * `POST /auth/logout` answers 204 — or, when the OIDC issuer advertises an `end_session_endpoint`,
 * 200 with the URL the browser must visit to end the issuer's session too (RP-initiated logout).
 */
export const logoutResponseSchema = z.object({ endSessionUrl: z.string().url() })
export type LogoutResponse = z.infer<typeof logoutResponseSchema>

export { isSameOriginPath }

/** A same-origin relative path (`/settings/members`), never a full URL — open-redirect guard. */
export const redirectToSchema = z
  .string()
  .max(2048)
  .refine(isSameOriginPath, 'Must be a relative path')

/**
 * `POST /auth/cli/confirm` — the signed-in person's "yes" on `/cli/confirm`. `redirectUri` is
 * re-validated on the server; `hostname` names the key; `state` is the value the CLI generated,
 * handed back in the loopback callback untouched so the CLI can match it to its own login.
 */
export const cliConfirmRequestSchema = z.object({
  redirectUri: z.string().max(2048),
  hostname: z.string().max(253).optional(),
  state: z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,256}$/)
    .optional(),
})
export type CliConfirmRequest = z.infer<typeof cliConfirmRequestSchema>

export const cliConfirmResponseSchema = z.object({
  /** The loopback URL to send the browser to; it carries the new key in its query. */
  redirectTo: z.string(),
})
export type CliConfirmResponse = z.infer<typeof cliConfirmResponseSchema>

const redirectUriSchema = z.string().max(2048)
/** base64url of the SHA-256 of the native app's verifier (PKCE S256). */
const challengeSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const nativeStateSchema = z.string().regex(/^[A-Za-z0-9_-]{32,256}$/)

/**
 * `GET /auth/native`: what a native app opens the system browser with. `redirect_uri` is one a unit
 * declares (`nativeSignIn`); `state` is the app's own value, handed back untouched.
 */
export const nativeSignInQuerySchema = z.object({
  redirect_uri: redirectUriSchema,
  challenge: challengeSchema,
  state: nativeStateSchema,
})

/** `GET /auth/native/request`: who would be signed in, to which app. The page shows these. */
export const nativeSignInDetailsSchema = z.object({
  app: z.object({ name: z.string() }),
  user: z.object({ id: z.string().uuid(), name: z.string(), email: z.string() }),
  tenant: z.object({ id: z.string().uuid(), name: z.string() }),
})
export type NativeSignInDetails = z.infer<typeof nativeSignInDetailsSchema>

/**
 * `POST /auth/native/confirm`: the person's "yes", naming the account and the organisation the page
 * showed them, so a session that changed in another tab is refused rather than handed over.
 */
export const nativeConfirmRequestSchema = z.object({
  redirectUri: redirectUriSchema,
  challenge: challengeSchema,
  state: nativeStateSchema,
  userId: z.string().uuid(),
  tenantId: z.string().uuid(),
})
export type NativeConfirmRequest = z.infer<typeof nativeConfirmRequestSchema>

export const nativeConfirmResponseSchema = z.object({
  /** The app's redirect URI with `code` and `state`, for the page to navigate to. */
  redirectTo: z.string(),
})
export type NativeConfirmResponse = z.infer<typeof nativeConfirmResponseSchema>

/** `POST /auth/native/redeem`: the one-time code, and the verifier only the asking app holds. */
export const nativeRedeemRequestSchema = z.object({
  code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
})
export type NativeRedeemRequest = z.infer<typeof nativeRedeemRequestSchema>

export const magicLinkRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  redirectTo: redirectToSchema.optional(),
})
export type MagicLinkRequest = z.infer<typeof magicLinkRequestSchema>

export const selectTenantRequestSchema = z.object({
  tenantId: z.string().uuid(),
})

/** Dev-only login without email; the server refuses it in production. */
export const devLoginRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(1).max(100).optional(),
  redirectTo: redirectToSchema.optional(),
})
