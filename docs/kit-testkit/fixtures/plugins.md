# `@rocketflare/kit-testkit/fixtures/plugins`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/plugins.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The pure rules a well-formed plugin obeys, factored out of `packages/kit-testkit/checks/config/plugins.test.ts` so the suite can both exercise them with fixtures and run them over whatever is installed.

**Functions:** [`deepImportIssue`](#deepimportissue) · [`dynamicImportShape`](#dynamicimportshape) · [`emailHandlerIssues`](#emailhandlerissues) · [`eventDeclarationIssues`](#eventdeclarationissues) · [`headerItemIssues`](#headeritemissues) · [`hostDirIdOf`](#hostdiridof) · [`installedPluginAnchors`](#installedpluginanchors) · [`installedPlugins`](#installedplugins) · [`installedPluginTomlIssues`](#installedplugintomlissues) · [`installedPluginVersions`](#installedpluginversions) · [`isPluginEntry`](#ispluginentry) · [`isPluginFile`](#ispluginfile) · [`normaliseModulePath`](#normalisemodulepath) · [`pluginIdOfPath`](#pluginidofpath) · [`pluginImportCrossing`](#pluginimportcrossing) · [`pluginImportFindings`](#pluginimportfindings) · [`pluginImportIssue`](#pluginimportissue) · [`publicMountIssues`](#publicmountissues) · [`publicMountOptionIssues`](#publicmountoptionissues) · [`publicSiteClaims`](#publicsiteclaims) · [`publicSiteIssues`](#publicsiteissues) · [`queryKeyRootIssues`](#querykeyrootissues) · [`resolveSpecifier`](#resolvespecifier) · [`staticImports`](#staticimports) · [`uiEntryIssues`](#uientryissues) · [`uploadTargetIssues`](#uploadtargetissues)

**Constants:** [`BARRELS`](#barrels) · [`DECLARED_ENTRIES`](#declared_entries) · [`HOST_FILES_DIR`](#host_files_dir) · [`MAX_UPLOAD_TARGET_BYTES`](#max_upload_target_bytes) · [`PLUGIN_HOST_ROOTS`](#plugin_host_roots) · [`PLUGIN_IMPORT_ENFORCEMENT`](#plugin_import_enforcement) · [`RESERVED_PLUGIN_IDS`](#reserved_plugin_ids)

**Interfaces:** [`EventDeclarations`](#eventdeclarations) · [`PublicSiteClaim`](#publicsiteclaim) · [`StaticImport`](#staticimport)

## BARRELS

const.

The barrels.

```ts
const BARRELS = [ … ]
```

## DECLARED_ENTRIES

const. Declared in `packages/kit-tools/src/plugins/internal/surface.d.mts`.

```ts
const DECLARED_ENTRIES: readonly string[]
```

## deepImportIssue

function.

One message when `importer` reaches past a plugin's published entry, else null.

```ts
function deepImportIssue(importer: string, specifier: string): string | null
```

## dynamicImportShape

function.

Dynamic `import(...)` specifiers, and how many of them load on demand.

```ts
function dynamicImportShape(source: string): { total: number; lazy: number }
```

## emailHandlerIssues

function.

**One local part, one owner** (the `emailHandlers` slot).

```ts
function emailHandlerIssues( plugins: readonly { id: string; localParts: readonly string[] }[] ): string[]
```

## eventDeclarationIssues

function.

**Declared, namespaced, once; subscribed only to what is declared**.

```ts
function eventDeclarationIssues(d: EventDeclarations): string[]
```

## EventDeclarations

interface.

Everything the event rule reads, gathered from the barrels so the rule stays pure.

```ts
interface EventDeclarations
```

- `declared: readonly { id: string; events: readonly string[] }[]` — Each plugin's declared names (`SharedPlugin.events` keys).
- `handlers: readonly { owner: string; event: string; name: string }[]` — Each subscription.
- `agentEvents: readonly { agentKey: string event: string kind: 'trigger' | 'bindable' unitOnly?: boolean }[]` — Each agent's `triggers` and `bindable` entries; `unitOnly` when the agent is `meta.startedBy: 'unit'`.

## headerItemIssues

function.

A plugin's top-bar items (`UiPlugin.header`).

```ts
function headerItemIssues( id: string, items: readonly { id: string; placement?: string; order?: number }[] ): string[]
```

## HOST_FILES_DIR

const. Declared in `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`.

```ts
const HOST_FILES_DIR: string
```

## hostDirIdOf

function. Declared in `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`.

```ts
function hostDirIdOf(repoPath: string): string | null
```

## installedPluginAnchors

function.

Each installed plugin's manifest, by id, as a repo path.

```ts
function installedPluginAnchors(repoRoot: string): Map<string, string>
```

## installedPlugins

function.

Each plugin this checkout has installed (the manifest, with its git-ignored sidecar for a `--local` install) and the platform resources its `plugin.json` declares.

```ts
function installedPlugins(repoRoot: string): PluginResources[]
```

## installedPluginTomlIssues

function.

What the gate's plugin rule finds in the app's two tomls for the installed plugins.

```ts
function installedPluginTomlIssues( repoRoot: string, options: { requireProvisioned?: boolean; unprovisioned?: readonly EnvName[] } = {} ): string[]
```

## installedPluginVersions

function.

Each installed plugin's release, by id, as the manifest records it (null for a local one).

```ts
function installedPluginVersions(repoRoot: string): Map<string, string | null>
```

## isPluginEntry

function.

The published entries of a plugin.

```ts
function isPluginEntry(repoPath: string): boolean
```

## isPluginFile

function. Declared in `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`.

```ts
function isPluginFile(repoPath: string): boolean
```

## MAX_UPLOAD_TARGET_BYTES

const.

The largest single `PUT` R2 (and S3) accepts; a target above it could never be uploaded.

```ts
const MAX_UPLOAD_TARGET_BYTES = 5 * 1024 ** 3
```

## normaliseModulePath

function. Declared in `packages/kit-tools/src/plugins/internal/surface.d.mts`.

```ts
function normaliseModulePath(p: string): string
```

## PLUGIN_HOST_ROOTS

const. Declared in `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`.

Places in the repository a plugin could reach into; anything else is a third-party package.

```ts
const PLUGIN_HOST_ROOTS: readonly string[]
```

## PLUGIN_IMPORT_ENFORCEMENT

const.

Whether the rule FAILS the suite or only reports.

```ts
const PLUGIN_IMPORT_ENFORCEMENT: 'warn' | 'fail'
```

## pluginIdOfPath

function. Declared in `packages/kit-tools/src/plugins/internal/surface.d.mts`.

```ts
function pluginIdOfPath(repoPath: string): string | null
```

## pluginImportCrossing

function. Declared in `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`.

The host module an import reaches past the declared entries, or null when it is allowed.

```ts
function pluginImportCrossing( importer: string, specifier: string, line?: number ): { target: string; message: string } | null
```

## pluginImportFindings

function. Declared in `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`.

```ts
function pluginImportFindings( files: readonly string[], read: (file: string) => string ): PluginImportFinding[]
```

## pluginImportIssue

function. Declared in `packages/kit-tools/src/plugins/internal/plugin-lib.d.mts`.

The import rule as one message, or null.

```ts
function pluginImportIssue(importer: string, specifier: string, line?: number): string | null
```

## publicMountIssues

function.

Where a plugin may mount a route with NO auth.

```ts
function publicMountIssues( id: string, publicPrefixes: readonly string[], authedPrefixes: readonly string[] ): string[]
```

## publicMountOptionIssues

function.

The guards a public mount may declare (`PluginPublicMount`'s third element).

```ts
function publicMountOptionIssues( id: string, prefix: string, options: PluginPublicMountOptions | undefined, ceiling: number = MAX_PUBLIC_MOUNT_BODY_BYTES ): string[]
```

## PublicSiteClaim

interface.

One plugin's `publicSites`, evaluated against a config so the rule below stays pure.

```ts
interface PublicSiteClaim
```

- `id: string`
- `hosts: readonly string[] | null` — `null` is the dormant answer.
- `forms?: readonly PublicSiteFormPath[]`
- `csp?: readonly PublicSiteCsp[]` — What `csp(host, config, '/')` returned, for each claimed host.

## publicSiteClaims

function.

The claims of every plugin and domain that declares `publicSites`.

```ts
function publicSiteClaims( plugins: readonly AnyServerPlugin[], config: AppConfig ): PublicSiteClaim[]
```

## publicSiteIssues

function.

What a plugin's public hosts must obey.

```ts
function publicSiteIssues( claims: readonly PublicSiteClaim[], appHost?: string, ceiling: number = MAX_PUBLIC_MOUNT_BODY_BYTES ): string[]
```

## queryKeyRootIssues

function.

Roots a plugin declares that do not carry its namespace.

```ts
function queryKeyRootIssues(id: string, roots: readonly string[]): string[]
```

## RESERVED_PLUGIN_IDS

const. Declared in `packages/kit-tools/src/plugins/internal/surface.d.mts`.

```ts
const RESERVED_PLUGIN_IDS: ReadonlySet<string>
```

## resolveSpecifier

function. Declared in `packages/kit-tools/src/plugins/internal/surface.d.mts`.

```ts
function resolveSpecifier(importer: string, specifier: string): string | null
```

## StaticImport

interface. Declared in `packages/kit-tools/src/plugins/internal/surface.d.mts`.

```ts
interface StaticImport
```

- `specifier: string`
- `typeOnly: boolean`
- `line: number`

## staticImports

function. Declared in `packages/kit-tools/src/plugins/internal/surface.d.mts`.

```ts
function staticImports(source: string): StaticImport[]
```

## uiEntryIssues

function.

Everything wrong with a plugin's UI entry.

```ts
function uiEntryIssues(file: string, source: string): string[]
```

## uploadTargetIssues

function.

A plugin's `uploadTargets`.

```ts
function uploadTargetIssues( id: string, targets: readonly { id: string; maxBytes: number }[] | undefined ): string[]
```
