/**
 * Reading a feature flag: the one check every gate makes, on the server and in an app or a plugin
 * (`@rocketflare/kit-sdk/auth` and the plugin API re-export this same function). Where a flag
 * comes from is `./internal/resolve.ts`; the stored half is `./internal/features.ts`.
 */

/**
 * `true` when this deployment ships the surface AND this organisation has it yet: `name` is in
 * the request's resolved `features` (`AuthContext.features`, a plugin's `auth.features`).
 *
 * **A feature flag is configuration, not a permission, and is deliberately NOT read through CASL.**
 *
 * `globalAdmin` is `can('manage', 'all')` and `support` is granted `access all`; in CASL `manage`
 * and `all` are wildcards covering every action on every subject — including `access` on
 * `Feature:<name>`. An ability check therefore answers "on" for platform staff whatever the
 * deployment ships, while `cubesFor` and `listTemplates`, which read this array, answer "off". Two
 * sources of truth, disagreeing, in the one design that set out to have exactly one — and the
 * disagreement hands unreleased surfaces to staff in production.
 *
 * Hence: every gate reads `AuthContext.features` (server) or `SessionResponse.features` (browser).
 * `applyFeatureFlags` still puts `Feature:<name>` in the ability for an app that genuinely wants
 * permission-style entitlements, but nothing that hides a dark surface may depend on it.
 */
export function hasFeature(auth: { readonly features: readonly string[] }, name: string): boolean {
  return auth.features.includes(name)
}
