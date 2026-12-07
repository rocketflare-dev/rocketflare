---
breaking: false
migrations: []
areas: [api, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

Knowledge extraction no longer adds names read from a document in a unit's collection (`documents.domain` other than `core`) to a shared entity, as it already did not for a group-restricted document.

- The mention still links to the entity by every name it has; only the alias write is skipped.
- Aliases stored by an earlier release stay: an alias records no document, so no migration can tell which ones a unit's document added without removing others.

## How to apply

- Take the kit's `packages/kit-ai` (it arrives with the kit upgrade).
- If the app ingests into a unit's collection (`ingestDocument(ctx, { domain })`) with the `knowledge-facts` flag on, list the entities such a document may have named and review their aliases by hand:

  ```sql
  select distinct e.tenant_id, e.id, e.name, e.aliases
  from knowledge_entities e
  join knowledge_facts f
    on f.tenant_id = e.tenant_id and f.entity_kind = 'staging' and f.entity_id = e.id::text
  join documents d on d.tenant_id = f.tenant_id and d.id = f.document_id
  where d.domain <> 'core' and cardinality(e.aliases) > 0;
  ```

## Conflicts to expect

- None.

## Verify

- `TEST_KIT_PACKAGES=kit-ai pnpm test api packages/kit-ai/tests/api/security/knowledge-unit-collection-names.test.ts` passes.
