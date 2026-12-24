# `@rocketflare/kit-testkit/fixtures/visitors`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/visitors.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

A real signed-in visitor of a public site.

**Functions:** [`visitorAs`](#visitoras)

**Interfaces:** [`TestVisitor`](#testvisitor) · [`VisitorOptions`](#visitoroptions)

## TestVisitor

interface.

```ts
interface TestVisitor
```

- `user: User`
- `tenantId: string`
- `host: string`
- `headers: { Cookie: string }` — The `Cookie` header alone, for a request the test builds itself.
- `request(path: string, init?: RequestInit, options?: RequestOptions): Promise<Response>` — `path` on their host, as their browser sends it.

## visitorAs

function.

```ts
async function visitorAs(db: KitDatabase, options: VisitorOptions): Promise<TestVisitor>
```

## VisitorOptions

interface.

```ts
interface VisitorOptions
```

- `role: RegisteredRole | (string & {})` — An external role, registered in the app and offered by an installed plugin.
- `tenantId: string`
- `host: string` — The site host they are signed in on, as its hosts var names it.
- `attrs?: Readonly<Record<string, unknown>>` — What `visitor.attrs` holds for this person, instead of what the plugin's own `personAttributes` would answer.
- `user?: Partial<NewUser>`
- `units?: readonly CoreUnit[]` — The units of the app under test, when it is not the app's own (`createApp(units)`).
