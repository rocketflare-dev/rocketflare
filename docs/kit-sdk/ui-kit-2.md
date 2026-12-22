# `@rocketflare/kit-sdk/ui-kit`, part 2

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ui-kit.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The COMPONENTS half of the UI kit — for a plugin's PAGES, never for its `ui/index.ts`.

The contents are in [`@rocketflare/kit-sdk/ui-kit`](ui-kit.md).

## SkeletonRows

function. Declared in `packages/kit-ui/src/components/shared/SectionPanel.tsx`.

Placeholder lines on their own, for panels that stay mounted while loading.

```ts
function SkeletonRows({ rows = 4, className = '' }: { rows?: number; className?: string })
```

## sourceFromCard

function. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

A document card (chat stream, tool result, search) as a source.

```ts
function sourceFromCard(card: DocumentCard): ProvenanceSource
```

## sourceFromCitation

function. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

A citation an agent returned (`{ documentId, title }`) as a source.

```ts
function sourceFromCitation(citation: { documentId: string title: string }): ProvenanceSource
```

## sourceFromFact

function. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

The source of a knowledge fact.

```ts
function sourceFromFact( source: { documentId: string documentTitle: string chunkId: string | null charStart: number | null charEnd: number | null quote: string }, meta?: string | null ): ProvenanceSource
```

## sourceTypeIcon

function. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

The icon a document's type label earns; a plain page when the type is unknown.

```ts
function sourceTypeIcon(typeLabel: string | null | undefined): Icon
```

## TabConfig

interface. Declared in `packages/kit-ui/src/components/shared/URLTabs.tsx`.

```ts
interface TabConfig
```

- `id: string`
- `label: string`
- `content: ReactNode`
- `icon?: ReactNode`
- `badge?: ReactNode` — A count beside the label — drawn as a small badge — or a node that draws its own (a tab that shows two counts, each in its own colour and words).

## timeAgo

function. Declared in `packages/kit-ui/src/display/format.ts`.

"3h ago" — for activity feeds and "last seen".

```ts
function timeAgo(value: Date | null | undefined, fallback = 'never'): string
```

## Toast

interface. Declared in `packages/kit-ui/src/components/shared/Toast.tsx`.

```ts
interface Toast
```

- `id: string`
- `message: string`
- `type: ToastType`
- `duration?: number`
- `action?: ToastAction`

## ToastAction

type. Declared in `packages/kit-ui/src/components/shared/Toast.tsx`.

What a toast carries.

```ts
type ToastAction = { label: string; to: string } | { label: string; onClick: () => void }
```

## ToastContainer

function. Declared in `packages/kit-ui/src/components/shared/Toast.tsx`.

Bottom-right stack.

```ts
function ToastContainer()
```

## ToastOptions

interface. Declared in `packages/kit-ui/src/components/shared/Toast.tsx`.

`showToast`'s third argument, when it is more than a duration.

```ts
interface ToastOptions
```

- `duration?: number` — ms until it dismisses itself (default 5000); 0 keeps it until dismissed
- `action?: ToastAction`

## ToastType

type. Declared in `packages/kit-ui/src/components/shared/Toast.tsx`.

```ts
type ToastType = 'success' | 'error' | 'warning' | 'info'
```

## UnitSectionProps

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

What a host page hands a section it renders in one of its slots (`UnitSections`).

```ts
interface UnitSectionProps
```

- `readonly slot: string` — `<host unit id>.<name>`, as the host page wrote it.
- `readonly recordType: string` — The host's record type, `<host unit id>:<name>` (the unit entity form).
- `readonly recordId: string`

## UnitSections

function. Declared in `packages/kit-ui/src/components/plugins/UnitSections.tsx`.

The slot.

```ts
function UnitSections({ slot, recordType, recordId, className }: UnitSectionsProps)
```

## UNLABELLED_NAV_GROUP

const. Declared in `packages/kit-ui/src/hooks/useNavigationEntries.ts`.

The heading an unlabelled nav group gets in a list.

```ts
const UNLABELLED_NAV_GROUP = 'Pages'
```

## UpdateBanner

function. Declared in `packages/kit-ui/src/components/shell/UpdateBanner.tsx`.

```ts
function UpdateBanner({ className = '' }: { className?: string })
```

## URLTabs

function. Declared in `packages/kit-ui/src/components/shared/URLTabs.tsx`.

Tabs whose active state lives in `?tab=`, so deep links and back/forward work.

```ts
function URLTabs({ tabs, defaultTab, param = 'tab', className = '', actions, keepMounted = false, }: URLTabsProps)
```

## useAgentContracts

function.

The app's agent contracts, composed over every unit's agent keys.

```ts
function useAgentContracts(): UiContracts['agents']
```

## useAppStale

function. Declared in `packages/kit-ui/src/api/app-version.ts`.

`isAppStale()`, re-rendering when it changes.

```ts
function useAppStale(): boolean
```

## useAuth

function. Declared in `packages/kit-ui/src/hooks/useAuth.tsx`.

```ts
function useAuth(): AuthContextValue
```

## useCitationSources

function. Declared in `packages/kit-ui/src/hooks/useCitationSources.ts`.

```ts
function useCitationSources(citations: readonly Citation[]): ProvenanceSource[]
```

## useFeature

function. Declared in `packages/kit-ui/src/hooks/usePermissions.ts`.

Is a feature on for this session? Reads `session.features` — the array the server resolved — and NEVER the ability.

```ts
function useFeature(name: FeatureName): boolean
```

## useGroups

function. Declared in `packages/kit-ui/src/hooks/useGroups.ts`.

```ts
function useGroups(typeId?: string, enabled = true)
```

## useGroupTypes

function. Declared in `packages/kit-ui/src/hooks/useGroups.ts`.

```ts
function useGroupTypes(enabled = true)
```

## useMyGroups

function. Declared in `packages/kit-ui/src/hooks/useGroups.ts`.

Every member may read their OWN groups — the profile list, and what the picker offers them.

```ts
function useMyGroups()
```

## useNavigationEntries

function. Declared in `packages/kit-ui/src/hooks/useNavigationEntries.ts`.

`navigationEntries` for the signed-in reader, over the app's assembly.

```ts
function useNavigationEntries(): NavigationEntry[]
```

## usePermissions

function. Declared in `packages/kit-ui/src/hooks/usePermissions.ts`.

```ts
function usePermissions()
```

## useRoleContracts

function.

```ts
function useRoleContracts(): UiContracts['roles']
```

## useRoleLabel

function. Declared in `packages/kit-ui/src/hooks/useRoleLabel.ts`.

```ts
function useRoleLabel(): (role: string) => string
```

## useTenancyMode

function. Declared in `packages/kit-ui/src/hooks/useAuth.tsx`.

`'single'` hides OrgSwitcher, /select-tenant and org create/delete.

```ts
function useTenancyMode(): TenancyMode
```

## useToastStore

const. Declared in `packages/kit-ui/src/components/shared/Toast.tsx`.

```ts
const useToastStore = create(…)
```

## useUiExtensions

function. Declared in `packages/kit-ui/src/components/plugins/plugin-extensions.ts`.

Every unit's entries under `key`, from the mounted assembly.

```ts
function useUiExtensions(key: string): readonly unknown[]
```

## useUiExtensionSources

function. Declared in `packages/kit-ui/src/components/plugins/plugin-extensions.ts`.

Which units contributed under `key`, from the mounted assembly.

```ts
function useUiExtensionSources(key: string): readonly string[]
```

## VisibilityModal

function. Declared in `packages/kit-ui/src/components/shared/VisibilityModal.tsx`.

```ts
function VisibilityModal({ open, onClose, name, visibility, groups, available, tenantName, isSaving = false, onSave, }: VisibilityModalProps)
```

## VisibilityModalProps

interface. Declared in `packages/kit-ui/src/components/shared/VisibilityModal.tsx`.

```ts
interface VisibilityModalProps
```

- `open: boolean`
- `onClose: () => void`
- `name: string` — What the resource is called, for the title.
- `visibility: ResourceVisibility`
- `groups: GroupRef[]`
- `available: GroupRef[]` — What this person may share with — every group for an admin, their own for a member.
- `tenantName?: string`
- `isSaving?: boolean`
- `onSave: (next: { visibility: ResourceVisibility; groupIds: string[] }) => void`
