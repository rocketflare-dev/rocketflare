# `@rocketflare/kit-testkit/fixtures/knowledge-facts`

**Generated. Do not edit.** Written with `docs/plugin-api.md` by `node packages/kit-tools/bin/plugin-api-doc.mjs` from `packages/kit-testkit/src/fixtures/knowledge-facts.ts` and the files it re-exports. Signatures are the source's own text; an inferred type is not spelled out.

Seeding knowledge facts straight into the tables, for the review, card and tool tests.

**Functions:** [`linkConflict`](#linkconflict) · [`searchOrganisation`](#searchorganisation) · [`seedDocument`](#seeddocument) · [`seedEntity`](#seedentity) · [`seedFact`](#seedfact) · [`useKnowledgeEntityTypes`](#useknowledgeentitytypes)

## linkConflict

function.

Link two seeded facts as a conflict, both `conflicting` (what extraction writes).

```ts
async function linkConflict( db: AiKnowledgeDatabase, tenantId: string, ...ids: string[] ): Promise<void>
```

## searchOrganisation

function.

What a search of one organisation's knowledge finds with nothing withheld (every group's documents, as a global admin's search sees them).

```ts
function searchOrganisation( db: AiKnowledgeDatabase, env: TestEnv, tenantId: string, query: string, limit = 5 )
```

## seedDocument

function.

```ts
async function seedDocument( db: AiKnowledgeDatabase, input: { tenantId: string title: string ownerUserId?: string | null groupIds?: string[] /** When it was added, and written. */ createdAt?: Date } )
```

## seedEntity

function.

```ts
async function seedEntity( db: AiKnowledgeDatabase, input: { tenantId: string name: string type?: string aliases?: string[] possibleMatches?: PossibleMatchCandidate[] reviewerUserId?: string | null } )
```

## seedFact

function.

```ts
async function seedFact( db: AiKnowledgeDatabase, input: { tenantId: string entityId: string documentId: string key?: string value: unknown /** The entity the value names, as `<kind>:<type>:<id>` (`valueRefOf`). */ valueRef?: string | null state?: FactState confidence?: number sourceKind?: SourceKind observedAt?: Date reviewerUserId?: string | null entityKind?: 'staging' | 'domain' entityType?: string validFrom?: Date | null validTo?: Date | null quote?: string } )
```

## useKnowledgeEntityTypes

function.

The knowledge entity types the code under test reads are `types` (a test's own, in place of the units' declarations), until `null` puts the units' back.

```ts
function useKnowledgeEntityTypes(types: readonly EntityTypeRegistration[] | null): void
```
