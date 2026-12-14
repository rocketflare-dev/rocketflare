# The 1.x seams: where an edit to kit code goes instead

Rung 2 of the ladder. Each row: what the app writes, where, and the 0.x edit it replaces. A seam
leaves the package as released, so it is always preferred over an edit to the package file. Paths are from the
app's root; the doc column says where the seam is explained. When no row fits, the edit is a
move or an edit to the package file (the last section lists the known gaps).

## Access and roles

| Seam | The app writes | Replaces | Doc |
| --- | --- | --- | --- |
| Role cells | `withCells(...)` around `roles` in `apps/web/src/kit.ts` | editing `kitRoles` or permission files | `docs/ROLES.md` §1 |
| Role properties | `withProperties(...)` on the same `roles` (e.g. `seesAllRows`) | role-name checks in kit-core | `docs/ROLES.md` §4 |
| App roles | `APP_ROLES` in `packages/shared/src/units.ts` | role enums in kit-contracts | `docs/ROLES.md` §5 |
| Unit grants | a domain's `grants` and its shared `subjects` (`apps/web/src/example-hr/index.ts`) | a CASL subject added to kit-core | `docs/ROLES.md` §9 |

## UI shell

| Seam | The app writes | Replaces | Doc |
| --- | --- | --- | --- |
| Brand data | `BRAND` in `apps/web/src/brand.ts` | app info and dev accounts in kit files | `docs/CONCEPTS.md` §7 |
| A dev account for a role the app adds | `devAccountsExtra` in `BRAND` (`apps/web/src/brand.ts`) | an edit to kit-ui's `dev-accounts.ts` | `docs/CONCEPTS.md` §7 |
| Brand drawings | `apps/web/src/ui/brand/` (`BrandMark.tsx`, `LoginArt.tsx`, `loginPanelArt`) | the logo and sign-in panel in kit-ui | `docs/ADAPTING.md` §1 |
| Sign-in frame | `AuthFrame` (a `ComponentType<AuthCardProps>`, may draw `KitAuthFrame` inside) or `authHeaderTagline` on `brand` in `apps/web/src/ui/brand/index.ts`; a header there may use the public `@rocketflare/kit-ui/components/shell/ThemeToggle` and `@rocketflare/kit-ui/hooks/useAppInfo` | editing `AuthCard` or the public pages (`Login.tsx`, `InviteAccept.tsx`…) | `apps/web/src/ui/brand/index.ts` |
| Side nav brand row | `NavBrand` (a `ComponentType<{ collapsed: boolean; name: string }>`) on `brand` in `apps/web/src/ui/brand/index.ts` | editing the brand row in `SideNav.tsx` | `docs/CONCEPTS.md` §7 |
| Theme tokens | `apps/web/src/shared/theme-tokens.css`, `[data-theme]` blocks in `apps/web/src/ui/theme.css`; own rules at the end of `apps/web/src/ui/index.css` | restyling kit components or the kit stylesheet | `docs/CONCEPTS.md` §7 |
| Themes (names, labels, how many) | `apps/web/src/ui/themes.ts` (`createKitUi({ themes })`), with each theme's blocks in `theme-tokens.css` and `theme.css` | `THEMES` in `ThemeToggle.tsx` | `docs/CONCEPTS.md` §7 |
| Side nav | `NAV` in `apps/web/src/ui/nav.ts` (`section`, `action`, `rows`, `activeOn`, `notActiveOn`, `badgeKey`, `badgeTone`), or a unit's `nav` | editing `SideNav.tsx` | `docs/CONCEPTS.md` §16 |
| Nav badges | a unit's `navBadges`, or `createKitUi({ navBadges })` in `apps/web/src/ui/kit.ts` | a key added in `useNavBadges.ts` | `docs/CONCEPTS.md` §16 |
| User-menu links | a unit's `userMenu`, or `createKitUi({ userMenu })` | the fixed list in `UserMenu.tsx` | `docs/CONCEPTS.md` §16 |
| Home links and cards | `apps/web/src/ui/pages/home-links.ts`, `apps/web/src/ui/pages/home-sections.ts`, or a unit's `homeLinks` / `homeCards` | kit Home components | `docs/CONCEPTS.md` §7 |
| Settings tabs | `apps/web/src/ui/pages/settings/tabs.ts`, or a unit's `settingsTabs` | `SettingsLayout` | `docs/ADAPTING.md` §3 |
| Header, agent forms | a unit's `header`, `agentForms`; the app's forms in `apps/web/src/ui/pages/agents/forms/index.ts` | the kit header and agent pages | `docs/CONCEPTS.md` §16 |

A replant carries the theme tokens under the kit's names `rocketflare-light` / `rocketflare-dark`;
an app that wants its own names renames them afterwards, in those three files.

## HTTP

| Seam | The app writes | Replaces | Doc |
| --- | --- | --- | --- |
| Any response header | `APP_RESPONSE_HEADERS` in `apps/web/src/api/response-headers.ts` | editing `security-headers.ts` | `docs/CONCEPTS.md` §3 |
| A unit's headers | `responseHeaders` in `defineDomain` | the same | `docs/ADAPTING.md` §3 |
| A third party's script, frames or connections in the CSP | `APP_CSP_SOURCES` in `apps/web/src/api/csp-sources.ts`, or a unit's `cspSources` (https origins by directive) | editing `security-headers.ts` | `docs/CONCEPTS.md` §3 |
| Keep out of search engines | `NO_INDEX = "true"` in both tomls' `[vars]` (never on a public site) | a hand-added `X-Robots-Tag` | `docs/DEPLOY.md` |
| Static-asset headers | a `_headers` file in `apps/web/src/ui/public/` (the Worker never sees those requests) | | `docs/CONCEPTS.md` §3 |
| Routes | a domain's `mounts`; a plugin's `publicMounts` and `apiPrefixes` | the kit mount table | `docs/ADAPTING.md` §3 |
| A route whose URL another party fixes (a vendor's webhook) | the unit's `outsideMounts` (`{ path, router, access, reason }`), releases after 1.3.0; on an older plant, ask the owner | a router hand-mounted in `api/index.ts`, or a changed URL the vendor's console still holds | `docs/CONCEPTS.md` §16, "Outside mounts" |

## AI and knowledge

| Seam | The app writes | Replaces | Doc |
| --- | --- | --- | --- |
| Knowledge filter | `knowledgeSearchTool(ctx, { name, description, filters })` or `searchKnowledge(ctx, { filters })` (`sourcePrefixes`) | a source filter in retrieval | `docs/CONCEPTS.md` §9 |
| Agents and prompts | `CORE_AGENTS`, `AGENT_PROMPTS` in `apps/web/src/api/services/agents/registry.ts`; a unit's `agents`, `prompts`, `tools` (tools reach MCP too) | registries and prompts in kit packages | `docs/ADAPTING.md` §3 |
| Knowledge sources | a unit's `knowledgeSources`, `knowledgeEntityTypes`; `ingestDocument` | kit-ai's entity registry and ingestion | `docs/CONCEPTS.md` §16 |
| Chat or knowledge off | drop `kitChatUnit` / `kitKnowledgeUnit` from `kitUnits` in `apps/web/src/kit.ts` | deleting kit code | `apps/web/src/kit.ts` |

## Units

A domain (`defineDomain`, `apps/web/src/<domain>/index.ts`, listed in `apps/web/src/app.ts`)
holds the app's own logic. Its slots: `mounts`, `responseHeaders`, `jobHandlers`,
`scheduledTasks`, `agents`, `prompts`, `tools`, `knowledgeSources`, `eventHandlers`,
`emailHandlers`, `uploadTargets`, `grants`, `hooks` (`onTenantCreated`, `seed`…), `extensions`.
Its contracts (`packages/shared/src/<domain>/`): `jobs`, `subjects`, `features`, `config` (a zod
shape for `[vars]`), `events`. Its UI (`defineDomainUi`): `routes`, `nav`, `settingsTabs`,
`homeLinks`, `homeCards`, `header`, `queryKeys`, `navBadges`, `userMenu`, `agentForms`. A new
table is the domain's `db/schema.ts`. The kit-sdk subpaths a domain imports are listed in
`docs/KIT-API.md` §1. `docs/CONCEPTS.md` §20 is the reference.

Domains follow the business's areas. A 0.x feature flag is a rollout switch (a unit's
`features`), never a reason to split its code into a domain of its own.

**A plugin that needs a domain** never imports it (a plugin must work with the domain off, or in
another app). Pick by what the plugin needs:

- a query or a contribution: an extension key the plugin declares and reads (`extensions(ctx,
  key)`, `useUiExtensions(key)` in the UI), which the domain fills;
- work that must happen in the domain's own transaction (clearing a link to a row it deletes):
  a function the plugin publishes (`definePublic`, from its server entry), which the domain calls
  inside that transaction (the domain lists the plugin in `dependsOn`; while the plugin is off the
  call is refused, so say what skipping it leaves behind);
- a reaction after the commit: an event, the plugin's own, which the domain handles (a plugin
  handling the domain's event would depend on its contracts). Never for work that must commit
  with the change.

A 0.x foreign key from a plugin's table to a domain's becomes the second: the domain calls the
plugin's function in every path that deletes the row, with a test; the generated migration's
drop of that key is then intended, and its entry in the explained file says so.

**Code several domains share** (`docs/CONCEPTS.md` §20, "Code two domains share"): server code
in the domain that owns it, behind its `public.ts`; UI helpers (a picker, a hook, an error state)
behind the `ui/public.ts` of the hub domain the others already depend on; pure code (zod only) in
a folder of the app's own under `packages/shared/src/`. A domain that must stay standalone (it
works while the hub is off) keeps its own copy, with a line in each copy naming the other, rather
than gain a `dependsOn` edge that ties it to the hub (whose doors refuse while it is off,
`DomainUnavailableError`).

## CLI, names, config, tests

| Seam | The app writes | Replaces | Doc |
| --- | --- | --- | --- |
| CLI names | `NAMES` in `apps/cli/src/cli.ts` (`bin`, `envPrefix`, `configDir`, `apiKeyPrefix`) | kit-cli config names | `docs/ADAPTING.md` §1 |
| Server slug | `BRAND.slug` in `apps/web/src/brand.ts` | API-key prefix edits | `docs/ADAPTING.md` §1 |
| CLI commands | `APP_COMMANDS` in `apps/cli/src/app.ts` | editing kit-cli commands | `docs/ADAPTING.md` §3 |
| Config | a var in both tomls' `[vars]`, read by `loadConfig` (`apps/web/src/config.ts`) | a kit default changed in code | `docs/DEPLOY.md` |
| Feature flags | a unit's `features` | `CORE_FEATURES` | `docs/CONCEPTS.md` §15 |
| Test helpers | `@testkit/integration`, `@testkit/unit`, `@rocketflare/kit-testkit/fixtures/*` | copying kit test helpers | `packages/kit-testkit/README.md` |

## No seam yet: a move or an edit

- The app's own symbols added to a kit service, helper or registry: **move** them to an app file.
- A kit component restyled beyond the tokens: edit.
- A column on a kit table: edit, or the app's own table beside it.
- Kit behaviour changed (a default, a limit with no config var, a provider option): edit.
- Hiding kit menu links, a realtime subscription hook, a public agent-run step API,
  constraint-aware unique violations, per-provider model options: edit, and say in the item's
  note that 1.x has no seam for it.
- Email templates are neutral and have no slot: edit.
