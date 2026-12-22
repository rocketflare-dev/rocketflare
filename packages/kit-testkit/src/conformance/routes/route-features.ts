/**
 * The deployment the route suites run as (`app-host.ts`): the flags its `FEATURES_ENABLED` ships.
 * The check ships the MCP server and integrations always, and with it the app's own `environmentGated` flags named
 * in `apps/web/src/kit-checks.ts` under `routeFeatures` (flag → why), so a kit route the app mounts
 * behind a gate of its own answers as it does deployed, not 404 `feature_disabled` (#453).
 *
 * An entry is refused, failing the check before any case runs, when it names no flag the app
 * declares, a flag `FEATURES_ENABLED` does not decide (not `environmentGated`), or a flag the
 * check ships anyway: each would excuse nothing.
 */

/** The flags every run of the route suites ships, whatever the app says. */
export const ROUTE_CHECK_FEATURES: readonly string[] = ['mcp', 'integrations']

/** The problems with the app's `routeFeatures` entries, against its feature registry. */
export function routeFeatureProblems(
  entries: Readonly<Record<string, string>>,
  flags: Readonly<Record<string, { readonly environmentGated: boolean }>>
): string[] {
  const problems: string[] = []
  for (const flag of Object.keys(entries)) {
    if (ROUTE_CHECK_FEATURES.includes(flag)) {
      problems.push(`routeFeatures › ${flag}: the route check ships it already — drop the entry`)
    } else if (!Object.hasOwn(flags, flag)) {
      problems.push(`routeFeatures › ${flag}: no feature flag of this app is called that`)
    } else if (!flags[flag]?.environmentGated) {
      problems.push(
        `routeFeatures › ${flag}: not environmentGated, so FEATURES_ENABLED does not decide it — drop the entry`
      )
    }
  }
  return problems
}

/** `FEATURES_ENABLED` for the suites: the check's own flags, then the app's, `with` or without them. */
export function routeFeaturesEnabled(
  appFlags: readonly string[],
  options: { readonly withCheckFeatures?: boolean } = {}
): string {
  const own = options.withCheckFeatures === false ? [] : ROUTE_CHECK_FEATURES
  return [...new Set([...own, ...appFlags])].join(',')
}
