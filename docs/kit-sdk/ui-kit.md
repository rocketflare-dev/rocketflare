# `@rocketflare/kit-sdk/ui-kit`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/ui-kit.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

The COMPONENTS half of the UI kit — for a plugin's PAGES, never for its `ui/index.ts`.

**Functions:** [`AccessBadge`](#accessbadge) · [`AccessPicker`](#accesspicker) · [`AlertModal`](#alertmodal) · [`Avatar`](#avatar) · [`AvatarStack`](#avatarstack) · [`Breadcrumbs`](#breadcrumbs) · [`ConfirmModal`](#confirmmodal) · [`DocumentCard`](#documentcard) · [`DocumentLink`](#documentlink) · [`documentLinkProps`](#documentlinkprops) · [`EmptyState`](#emptystate) · [`EmptyStateCard`](#emptystatecard) · [`FieldError`](#fielderror) · [`fieldErrorFor`](#fielderrorfor) · [`formatBytes`](#formatbytes) · [`formatDate`](#formatdate) · [`formatDateTime`](#formatdatetime) · [`formatDuration`](#formatduration) · [`initials`](#initials) · [`LoadingIndicator`](#loadingindicator) · [`LogoMark`](#logomark) · [`MarkdownImageLink`](#markdownimagelink) · [`Modal`](#modal) · [`notifyUnauthorized`](#notifyunauthorized) · [`PageHeader`](#pageheader) · [`PaginationControls`](#paginationcontrols) · [`passagesLabel`](#passageslabel) · [`Provenance`](#provenance) · [`ProvenanceLink`](#provenancelink) · [`ProvenanceQuote`](#provenancequote) · [`SearchInput`](#searchinput) · [`SectionPanel`](#sectionpanel) · [`SectionPanelSkeleton`](#sectionpanelskeleton) · [`SettingInput`](#settinginput) · [`SettingRow`](#settingrow) · [`SettingToggle`](#settingtoggle) · [`setUnauthorizedHandler`](#setunauthorizedhandler) · [`showToast`](#showtoast) · [`SideNav`](#sidenav) · [`SkeletonRows`](ui-kit-2.md#skeletonrows) · [`sourceFromCard`](ui-kit-2.md#sourcefromcard) · [`sourceFromCitation`](ui-kit-2.md#sourcefromcitation) · [`sourceFromFact`](ui-kit-2.md#sourcefromfact) · [`sourceTypeIcon`](ui-kit-2.md#sourcetypeicon) · [`timeAgo`](ui-kit-2.md#timeago) · [`ToastContainer`](ui-kit-2.md#toastcontainer) · [`UnitSections`](ui-kit-2.md#unitsections) · [`UpdateBanner`](ui-kit-2.md#updatebanner) · [`URLTabs`](ui-kit-2.md#urltabs) · [`useAgentContracts`](ui-kit-2.md#useagentcontracts) · [`useAppStale`](ui-kit-2.md#useappstale) · [`useAuth`](ui-kit-2.md#useauth) · [`useCitationSources`](ui-kit-2.md#usecitationsources) · [`useFeature`](ui-kit-2.md#usefeature) · [`useGroups`](ui-kit-2.md#usegroups) · [`useGroupTypes`](ui-kit-2.md#usegrouptypes) · [`useMyGroups`](ui-kit-2.md#usemygroups) · [`useNavigationEntries`](ui-kit-2.md#usenavigationentries) · [`usePermissions`](ui-kit-2.md#usepermissions) · [`useRoleContracts`](ui-kit-2.md#userolecontracts) · [`useRoleLabel`](ui-kit-2.md#userolelabel) · [`useTenancyMode`](ui-kit-2.md#usetenancymode) · [`useUiExtensions`](ui-kit-2.md#useuiextensions) · [`useUiExtensionSources`](ui-kit-2.md#useuiextensionsources) · [`VisibilityModal`](ui-kit-2.md#visibilitymodal)

**Constants:** [`api`](#api) · [`Markdown`](#markdown) · [`UNLABELLED_NAV_GROUP`](ui-kit-2.md#unlabelled_nav_group) · [`useToastStore`](ui-kit-2.md#usetoaststore)

**Classes:** [`ApiError`](#apierror)

**Interfaces:** [`AccessPickerProps`](#accesspickerprops) · [`ApiRequestOptions`](#apirequestoptions) · [`AvatarPerson`](#avatarperson) · [`AvatarStackProps`](#avatarstackprops) · [`Breadcrumb`](#breadcrumb) · [`ChatCardContext`](#chatcardcontext) · [`ChatCardProps`](#chatcardprops) · [`Citation`](#citation) · [`DocumentCardProps`](#documentcardprops) · [`DocumentLinkProps`](#documentlinkprops-1) · [`ModalProps`](#modalprops) · [`NavigationChecks`](#navigationchecks) · [`NavigationEntry`](#navigationentry) · [`NavigationSources`](#navigationsources) · [`ProvenanceProps`](#provenanceprops) · [`ProvenanceSource`](#provenancesource) · [`ProvenanceWork`](#provenancework) · [`TabConfig`](ui-kit-2.md#tabconfig) · [`Toast`](ui-kit-2.md#toast) · [`ToastOptions`](ui-kit-2.md#toastoptions) · [`UnitSectionProps`](ui-kit-2.md#unitsectionprops) · [`VisibilityModalProps`](ui-kit-2.md#visibilitymodalprops)

**Types:** [`NavGuard`](#navguard) · [`ToastAction`](ui-kit-2.md#toastaction) · [`ToastType`](ui-kit-2.md#toasttype)

## AccessBadge

function. Declared in `packages/kit-ui/src/components/shared/AccessPicker.tsx`.

The read-only counterpart.

```ts
function AccessBadge({ visibility, groups, className = '', }: { visibility: ResourceVisibility groups: GroupRef[] className?: string })
```

## AccessPicker

function. Declared in `packages/kit-ui/src/components/shared/AccessPicker.tsx`.

```ts
function AccessPicker({ visibility, groupIds, available, onChange, tenantName, disabled = false, idPrefix = 'access', }: AccessPickerProps)
```

## AccessPickerProps

interface. Declared in `packages/kit-ui/src/components/shared/AccessPicker.tsx`.

```ts
interface AccessPickerProps
```

- `visibility: ResourceVisibility`
- `groupIds: string[]`
- `available: GroupRef[]` — The groups this person may share with — every group for an admin, their own for a member.
- `onChange: (next: { visibility: ResourceVisibility; groupIds: string[] }) => void`
- `tenantName?: string` — The organisation's name, so the tenant-wide option reads as a place rather than a word.
- `disabled?: boolean`
- `idPrefix?: string`

## AlertModal

function. Declared in `packages/kit-ui/src/components/shared/AlertModal.tsx`.

One-button acknowledgement on the `<dialog>` Modal.

```ts
function AlertModal({ isOpen, title, message, type = 'info', onClose }: AlertModalProps)
```

## api

const. Declared in `packages/kit-ui/src/api/api-client.ts`.

GET → no error toast by default (queries render their own error state); mutations → toast.

```ts
const api = { … }
```

## ApiError

class. Declared in `packages/kit-ui/src/api/api-client.ts`.

Thrown for every non-2xx response.

```ts
class ApiError extends Error
```

- `readonly status: number`
- `readonly code?: string`
- `readonly details?: unknown` — Structured detail from the envelope (zod issues, counts, offending ids…).
- `readonly body: ApiErrorBody`
- `constructor(body: ApiErrorBody)`
- `isStatus(status: number): boolean`
- `isClientError(): boolean`
- `isServerError(): boolean`
- `isAuthError(): boolean`

## ApiRequestOptions

interface. Declared in `packages/kit-ui/src/api/api-client.ts`.

```ts
interface ApiRequestOptions<T = unknown> extends Omit<RequestInit, 'body'>
```

- `showErrorToast?: boolean` — Show an error toast on failure (default.
- `showSuccessToast?: boolean` — **Deprecated.** No replacement: toasts are for errors only. The kit never shows a success toast, the changed UI
- `successMessage?: string` — **Deprecated.** No replacement: see `showSuccessToast`.
- `errorMessageTransform?: (message: string) => string` — Transform the error message before it is displayed
- `schema?: z.ZodType<T, unknown>` — Zod schema to validate the response against; throws a descriptive Error on mismatch.

## Avatar

function. Declared in `packages/kit-ui/src/components/shared/AvatarStack.tsx`.

One face.

```ts
function Avatar({ person, size = 'md', }: { person: AvatarPerson size?: keyof typeof SIZES })
```

## AvatarPerson

interface. Declared in `packages/kit-ui/src/components/shared/AvatarStack.tsx`.

```ts
interface AvatarPerson
```

- `id: string`
- `name: string`
- `avatarUrl?: string | null`

## AvatarStack

function. Declared in `packages/kit-ui/src/components/shared/AvatarStack.tsx`.

```ts
function AvatarStack({ people, total, max = 5, className = '' }: AvatarStackProps)
```

## AvatarStackProps

interface. Declared in `packages/kit-ui/src/components/shared/AvatarStack.tsx`.

```ts
interface AvatarStackProps
```

- `people: readonly AvatarPerson[]`
- `total?: number` — Everyone there is, when more than `people` — drives the "+N".
- `max?: number`
- `className?: string`

## Breadcrumb

interface. Declared in `packages/kit-ui/src/components/shared/PageHeader.tsx`.

```ts
interface Breadcrumb
```

- `label: string`
- `to?: string`

## Breadcrumbs

function. Declared in `packages/kit-ui/src/components/shared/PageHeader.tsx`.

The trail above a page title, on its own for a surface with no `PageHeader` (an editor toolbar).

```ts
function Breadcrumbs({ items, className = '', }: { items: Breadcrumb[] className?: string })
```

## ChatCardContext

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

Where a chat card sits, for a card that acts (confirm a proposal).

```ts
interface ChatCardContext
```

- `readonly conversationId?: string`
- `readonly current?: boolean`
- `readonly continueAfterApproval?: (approvalId: string) => void` — The person answered a chat approval card (`<unit id>.approve-tool-call`).
- `readonly approvals?: ApprovalAnswers` — The chat's own answers to its approval cards.
  - `answer: (approvalId: string, body: AnswerChatApprovalRequest) => void`
  - `of: (approvalId: string) => ApprovalAnswerState | undefined`

## ChatCardProps

interface. Declared in `packages/kit-ui/src/components/plugins/plugin-slots.ts`.

What a unit's chat card is handed.

```ts
interface ChatCardProps extends ChatCardContext
```

- `readonly name: string` — `<unit id>.<name>`.
- `readonly value: unknown` — The unit's own shape, unparsed.

Inherited from [`ChatCardContext`](plugin-types.md#chatcardcontext).

## Citation

interface. Declared in `packages/kit-ui/src/hooks/useCitationSources.ts`.

A citation as an agent output stores it — any agent's, not one example's.

```ts
interface Citation
```

- `documentId: string`
- `title: string`

## ConfirmModal

function. Declared in `packages/kit-ui/src/components/shared/ConfirmModal.tsx`.

Two-button confirmation on the `<dialog>` Modal.

```ts
function ConfirmModal({ isOpen, title, message, confirmText = 'Confirm', cancelText = 'Cancel', confirmButtonClass = 'btn-primary', isLoading = false, onCancel, onConfirm, }: ConfirmModalProps)
```

## DocumentCard

function. Declared in `packages/kit-ui/src/components/shared/DocumentCard.tsx`.

```ts
function DocumentCard({ card, to, dense = false, footer }: DocumentCardProps)
```

## DocumentCardProps

interface. Declared in `packages/kit-ui/src/components/shared/DocumentCard.tsx`.

```ts
interface DocumentCardProps
```

- `card: DocumentCardData`
- `to?: string` — Where the title links; defaults to the card's own `href` (the viewer).
- `dense?: boolean` — Drop the excerpt and tighten the padding — for a list header above its own hits.
- `footer?: ReactNode` — Rendered under the excerpt.

## DocumentLink

function. Declared in `packages/kit-ui/src/components/shared/DocumentLink.tsx`.

```ts
function DocumentLink({ to, title, meta, status, id, typeLabel }: DocumentLinkProps)
```

## documentLinkProps

function. Declared in `packages/kit-ui/src/components/shared/DocumentLink.tsx`.

A `DocumentCard` as a one-liner.

```ts
function documentLinkProps(card: DocumentCardData): DocumentLinkProps
```

## DocumentLinkProps

interface. Declared in `packages/kit-ui/src/components/shared/DocumentLink.tsx`.

```ts
interface DocumentLinkProps
```

- `to: string`
- `title: string`
- `meta?: string` — One short fact after the title — a passage count, a size.
- `status?: DocumentCardData['status']` — Only rendered when it is not `indexed`.
- `id?: string`
- `typeLabel?: string | null` — "PDF", "Markdown"… picks the icon and is shown before `meta`.

## EmptyState

function. Declared in `packages/kit-ui/src/components/shared/EmptyState.tsx`.

"Nothing here yet" for lists and panels.

```ts
function EmptyState({ icon: Icon, message, description, action, className = '', size = 'md', }: EmptyStateProps)
```

## EmptyStateCard

function. Declared in `packages/kit-ui/src/components/shared/EmptyState.tsx`.

Panel-wrapped empty state for grid layouts.

```ts
function EmptyStateCard(props: EmptyStateProps)
```

## FieldError

function. Declared in `packages/kit-ui/src/components/shared/FieldError.tsx`.

Inline field error.

```ts
function FieldError({ message, id }: { message?: string | null; id?: string })
```

## fieldErrorFor

function. Declared in `packages/kit-ui/src/components/shared/FieldError.tsx`.

Pick the first zod issue for a field path out of a `safeParse` failure.

```ts
function fieldErrorFor( issues: readonly { path: readonly PropertyKey[]; message: string }[] | undefined, field: string ): string | undefined
```

## formatBytes

function. Declared in `packages/kit-ui/src/display/format.ts`.

"1.4 MB" — binary units, one decimal past KB, for file sizes on cards and detail rows.

```ts
function formatBytes(bytes: number | null | undefined, fallback = '—'): string
```

## formatDate

function. Declared in `packages/kit-ui/src/display/format.ts`.

```ts
function formatDate( value: Date | null | undefined, fallback = '—', now = new Date() ): string
```

## formatDateTime

function. Declared in `packages/kit-ui/src/display/format.ts`.

```ts
function formatDateTime( value: Date | null | undefined, fallback = '—', now = new Date() ): string
```

## formatDuration

function. Declared in `packages/kit-ui/src/display/format.ts`.

`840ms`, `12s`, `1m 12s`, `18h 2m`, `3d 4h` — how long something took, for run headers, steps and tool calls.

```ts
function formatDuration(ms: number): string
```

## initials

function. Declared in `packages/kit-ui/src/display/format.ts`.

"Olive Owner" → "OO"; falls back to the first letter of the email.

```ts
function initials(name: string | null | undefined, email?: string): string
```

## LoadingIndicator

function. Declared in `packages/kit-ui/src/components/shell/LoadingIndicator.tsx`.

DaisyUI spinner in the primary colour.

```ts
function LoadingIndicator({ size = 'md', centered = false, fullPage = false, className = '', }: LoadingIndicatorProps)
```

## LogoMark

function. Declared in `packages/kit-ui/src/components/shared/LogoMark.tsx`.

The app's logo.

```ts
function LogoMark({ className = 'w-7 h-7' }: { className?: string })
```

## Markdown

const. Declared in `packages/kit-ui/src/components/chat/Markdown.tsx`.

```ts
const Markdown = memo(…)
```

## MarkdownImageLink

function. Declared in `packages/kit-ui/src/components/shared/MarkdownImageLink.tsx`.

```ts
function MarkdownImageLink({ src, alt }: Pick<ComponentProps<'img'>, 'src' | 'alt'>)
```

## Modal

function. Declared in `packages/kit-ui/src/components/shared/Modal.tsx`.

`<dialog>`-based modal.

```ts
function Modal({ open, onClose, title, description, children, actions, closeButton = true, className = '', dismissable = true, initialFocus, placement = 'center', }: ModalProps)
```

## ModalProps

interface. Declared in `packages/kit-ui/src/components/shared/Modal.tsx`.

```ts
interface ModalProps
```

- `open: boolean`
- `onClose: () => void`
- `title?: ReactNode`
- `description?: ReactNode` — One line under the title, above the scrolling body.
- `children: ReactNode`
- `actions?: ReactNode` — Footer buttons
- `closeButton?: boolean` — Show the top-right close button (default true)
- `className?: string` — Extra classes on `.modal-box` (e.g. `max-w-2xl`)
- `dismissable?: boolean` — When false (work in flight), Escape, the backdrop and the close button do nothing.
- `initialFocus?: string` — The id of the control focus starts on when the modal opens (a form's first field still to fill).
- `placement?: 'center' | 'end'` — Where the box sits.

## NavGuard

type. Declared in `packages/kit-ui/src/hooks/useNavGuard.ts`.

Coarse role flags for routing (`AdminRoute` / `GlobalAdminRoute` semantics), a CASL `{ action, subject }` pair for per-page checks, a feature flag, a list meaning AND, or `{ any }` meaning OR.

```ts
type NavGuard = | 'admin' | 'globalAdmin' | { action: string; subject: string } /** * A feature flag: satisfied by `session.features`, NEVER by the ability. A global admin * holds `manage all`, which in CASL covers `access` on every `Feature:` subject, so an ability * check would show them a surface the deployment does not ship — and the server, which reads the * same array, would 404 the routes u …
```

## NavigationChecks

interface. Declared in `packages/kit-ui/src/hooks/useNavigationEntries.ts`.

```ts
interface NavigationChecks
```

- `canAccess: (guard: NavGuard | undefined) => boolean`
- `can: (action: string, subject: string) => boolean` — The ability, for a plugin's `settingsTabs({ can })`.

## NavigationEntry

interface. Declared in `packages/kit-ui/src/hooks/useNavigationEntries.ts`.

```ts
interface NavigationEntry
```

- `id: string` — Stable.
- `label: string`
- `to: string` — An in-app path, ready for `navigate()` / `<Link to>`.
- `group: string` — Where it lives.
- `icon?: ComponentType<{ className?: string }>`
- `keywords?: readonly string[]` — Extra words a search should match (a settings tab's contents, a quick link's description).
- `source: string` — `kit`, or the id of the plugin that contributed it.

## NavigationSources

interface. Declared in `packages/kit-ui/src/hooks/useNavigationEntries.ts`.

Where the list's kit entries come from.

```ts
interface NavigationSources
```

- `readonly nav: NavConfig` — The app's nav, before any unit's groups are spliced in (`KitUi.appNav`).
- `readonly quickLinks: readonly QuickLink[]`
- `readonly settings: KitSettings`
  - `readonly guard: NavGuard`
  - `readonly tabs: readonly SettingsTabInfo[]`
- `readonly navAnchor?: string` — The label a unit's group lands above when it names none (`composeNav`'s `defaultAnchor`).

## notifyUnauthorized

function. Declared in `packages/kit-ui/src/api/api-client.ts`.

Invoke the 401 handler.

```ts
function notifyUnauthorized(error: ApiError): void
```

## PageHeader

function. Declared in `packages/kit-ui/src/components/shared/PageHeader.tsx`.

Page title row.

```ts
function PageHeader({ title, description, breadcrumbs, badge, actions, className = '', }: PageHeaderProps)
```

## PaginationControls

function. Declared in `packages/kit-ui/src/components/shared/PaginationControls.tsx`.

"Showing X to Y of Z" + Previous/Next.

```ts
function PaginationControls({ pagination, onPageChange, isLoading = false, className = '', }: PaginationControlsProps)
```

## passagesLabel

function. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

```ts
function passagesLabel(n: number): string | null
```

## Provenance

function. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

```ts
function Provenance({ sources, work, layout = 'list', heading, lead, className = '', }: ProvenanceProps)
```

## ProvenanceLink

function. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

One source on one line.

```ts
function ProvenanceLink({ source, className = '', }: { source: ProvenanceSource className?: string })
```

## ProvenanceProps

interface. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

```ts
interface ProvenanceProps
```

- `sources: readonly ProvenanceSource[]`
- `work?: ProvenanceWork | null`
- `layout?: 'list' | 'inline'`
- `heading?: string` — The list's heading; defaults to "Source" / "N sources".
- `lead?: string` — `inline` only.
- `className?: string`

## ProvenanceQuote

function. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

A cited passage, verbatim, in an inset well, with "Show in document" when it can be located.

```ts
function ProvenanceQuote({ quote, to, className = '', }: { quote: string | null | undefined to?: string | null className?: string })
```

## ProvenanceSource

interface. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

```ts
interface ProvenanceSource
```

- `id: string` — The document id.
- `title: string`
- `to: string` — Where the title links — the viewer, or a deep link to the passage.
- `typeLabel?: string | null` — "PDF", "Markdown"… Null when the caller does not know (never guessed).
- `meta?: string | null` — One short fact after the title.
- `status?: DocumentStatus` — Shown only when it is not `indexed`.
- `quote?: string | null` — The passage the claim was read from, verbatim.
- `quoteTo?: string | null` — Where "Show in document" opens the quote; defaults to `to`.

## ProvenanceWork

interface. Declared in `packages/kit-ui/src/components/shared/Provenance.tsx`.

How the work was done — the run, its steps — on one line.

```ts
interface ProvenanceWork
```

- `summary: string`
- `to?: string` — A link to the run, when the reader is not already looking at it.
- `linkLabel?: string`

## SearchInput

function. Declared in `packages/kit-ui/src/components/shared/SearchInput.tsx`.

Debounced search box with a clear button, for server-side search on index pages.

```ts
function SearchInput({ value, onChange, placeholder = 'Search…', debounceMs = 300, className = '', size = 'md', 'aria-label': ariaLabel = 'Search', inputRef, }: SearchInputProps)
```

## SectionPanel

function. Declared in `packages/kit-ui/src/components/shared/SectionPanel.tsx`.

The default content container.

```ts
function SectionPanel({ title, description, actions, children, className = '', flush = false, id, }: SectionPanelProps)
```

## SectionPanelSkeleton

function. Declared in `packages/kit-ui/src/components/shared/SectionPanel.tsx`.

Loading placeholder shaped like `SectionPanel`, so content does not jump on resolve.

```ts
function SectionPanelSkeleton({ rows = 4, className = '', }: { rows?: number className?: string })
```

## SettingInput

function. Declared in `packages/kit-ui/src/components/shared/SettingRow.tsx`.

Single-line input variant.

```ts
function SettingInput({ id, label, description, value, onChange, placeholder, type = 'text', disabled, error, }: SettingInputProps)
```

## SettingRow

function. Declared in `packages/kit-ui/src/components/shared/SettingRow.tsx`.

"Label + description on the left, control on the right" — the settings-page row.

```ts
function SettingRow({ label, description, children, htmlFor, className = '', }: SettingRowProps)
```

## SettingToggle

function. Declared in `packages/kit-ui/src/components/shared/SettingRow.tsx`.

Toggle variant.

```ts
function SettingToggle({ id, label, description, checked, onChange, disabled, }: SettingToggleProps)
```

## setUnauthorizedHandler

function. Declared in `packages/kit-ui/src/api/api-client.ts`.

Register the global 401 handler.

```ts
function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void
```

## showToast

function. Declared in `packages/kit-ui/src/components/shared/Toast.tsx`.

Show a toast from anywhere, inside or outside React — optionally carrying an action.

```ts
function showToast(message: string, type: ToastType, options?: number | ToastOptions): void
```

## SideNav

function. Declared in `packages/kit-ui/src/components/shell/SideNav.tsx`.

```ts
function SideNav({ items, footer, forceCollapsed }: SideNavProps)
```
