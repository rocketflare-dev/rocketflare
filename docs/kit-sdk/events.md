# `@rocketflare/kit-sdk/events`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-sdk/src/events.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Realtime nudges, notifications, activity and Durable Objects.

**Functions:** [`durableObject`](#durableobject) · [`markNotificationsReadByData`](#marknotificationsreadbydata) · [`notify`](#notify) · [`notifyMany`](#notifymany) · [`nudge`](#nudge) · [`nudgeEntity`](#nudgeentity) · [`nudgeUser`](#nudgeuser) · [`nudgeUsers`](#nudgeusers) · [`realtimeEvent`](#realtimeevent) · [`recordActivityAs`](#recordactivityas) · [`rewordNotificationsByData`](#rewordnotificationsbydata)

**Interfaces:** [`ActivityInput`](#activityinput) · [`DurableObjectNamespaceLike`](#durableobjectnamespacelike) · [`NotifyInput`](#notifyinput) · [`Realtime`](#realtime)

**Types:** [`DurableObjectBindings`](#durableobjectbindings)

## ActivityInput

interface. Declared in `packages/kit-core/src/activity/activity.ts`.

```ts
interface ActivityInput
```

- `tenantId: string`
- `userId: string | null`
- `type: string` — Dotted event name, e.g. `member.invited`, `api_key.created`.
- `subjectType?: string | null`
- `subjectId?: string | null`
- `metadata?: ActivityMetadata`

## durableObject

function.

A Durable Object stub for one tenant, **with the tenant prefix built here rather than by the caller**.

```ts
function durableObject<Id, Stub>( namespace: DurableObjectNamespaceLike<Id, Stub>, tenantId: string, key?: string ): Stub
```

## DurableObjectBindings

type.

The bindings slice `durableObject` needs — so a plugin's helper can take less than the whole env.

```ts
type DurableObjectBindings = PluginBindings
```

Members of [`PluginBindings`](types.md#pluginbindings).

## DurableObjectNamespaceLike

interface.

What `durableObject` needs of a namespace, structurally.

```ts
interface DurableObjectNamespaceLike<Id, Stub>
```

- `idFromName(name: string): Id`
- `get(id: Id): Stub`

## markNotificationsReadByData

function. Declared in `packages/kit-core/src/notifications/notifications.ts`.

Mark read every unread notification of `type` whose `data[key]` is one of `values` — what a producer calls once the thing a notification asked about is over (an agent's question answered, expired or settled with its run), so the bell stops counting a question nobody can answer.

```ts
async function markNotificationsReadByData( db: KitDatabase, tenantId: string, type: string, key: string, values: string[], realtime?: Realtime ): Promise<number>
```

## notify

function. Declared in `packages/kit-core/src/notifications/notifications.ts`.

```ts
async function notify( db: KitDatabase, input: NotifyInput, realtime?: Realtime ): Promise<void>
```

## NotifyInput

interface. Declared in `packages/kit-core/src/notifications/notifications.ts`.

```ts
interface NotifyInput
```

- `tenantId: string`
- `userId: string`
- `type: string`
- `title: string`
- `body?: string | null`
- `data?: NotificationData`

## notifyMany

function. Declared in `packages/kit-core/src/notifications/notifications.ts`.

Same notification to several users (e.g. every owner/admin of a tenant).

```ts
async function notifyMany( db: KitDatabase, userIds: string[], input: Omit<NotifyInput, 'userId'>, realtime?: Realtime )
```

## nudge

function. Declared in `packages/kit-core/src/realtime/internal/realtime.ts`.

Tenant-wide nudge (member / invitation / tenant changes).

```ts
function nudge(rt: Realtime | undefined, event: RealtimeEvent): void
```

## nudgeEntity

function.

Nudge every socket in one tenant that a family of rows moved.

```ts
function nudgeEntity( realtime: Realtime | undefined, tenantId: string, entity: string, id?: string ): void
```

## nudgeUser

function. Declared in `packages/kit-core/src/realtime/internal/realtime.ts`.

One user's sockets in the tenant (their notifications).

```ts
function nudgeUser(rt: Realtime | undefined, userId: string, event: RealtimeEvent): void
```

## nudgeUsers

function. Declared in `packages/kit-core/src/realtime/internal/realtime.ts`.

```ts
function nudgeUsers( rt: Realtime | undefined, userIds: string[], event: RealtimeEvent ): void
```

## Realtime

interface. Declared in `packages/kit-core/src/realtime/internal/realtime.ts`.

Everything a service needs to nudge.

```ts
interface Realtime
```

- `defer: Defer`
- `hub: RealtimeHub | null`
- `announceNotifications?: AnnounceNotifications` — Tell the units that subscribe to `kit.notification.created` about new rows, committed ones only (`notificationAnnouncer`, `events/internal/notification-events.ts`).

## realtimeEvent

function. Declared in `packages/kit-core/src/realtime/internal/realtime.ts`.

```ts
function realtimeEvent( type: RealtimeEventType, tenantId: string, payload?: unknown ): RealtimeEvent
```

## recordActivityAs

function. Declared in `packages/kit-core/src/activity/activity.ts`.

Append one row to the tenant's activity log, written as `actor`.

```ts
async function recordActivityAs( db: KitDatabase, input: ActivityInput, actor: Actor | null | undefined ): Promise<void>
```

## rewordNotificationsByData

function. Declared in `packages/kit-core/src/notifications/notifications.ts`.

Reword every unread notification of `type` whose `data[key]` is one of `values`.

```ts
async function rewordNotificationsByData( db: KitDatabase, tenantId: string, type: string, key: string, values: string[], words: { body: string; data: NotificationData } ): Promise<number>
```
