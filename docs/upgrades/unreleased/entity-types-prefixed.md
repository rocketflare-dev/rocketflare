---
breaking: true
migrations: []
areas: [api, shared, db, docs]
touches_surfaces: [feature-knowledge, feature-evals]
requires_surfaces: []
manual: true
---

## What changed

Every knowledge entity type is now `<unit id>.<name>`, registered by the domain or plugin that owns it; a bare type is refused, and `APP_ENTITY_TYPES` with its file is gone.

- `ENTITY_TYPE_RE` in `packages/shared/src/ai/knowledge-facts.ts` requires the prefix, so `entityTypeSchema`, a type's `refs` and `entityCardParamSchema` refuse a bare name. `GET /api/knowledge/entities/:type/:id` answers a bare `:type` with a 400 `validation_failed` (it was a 404 for an unregistered one).
- `knowledgeEntityTypes()` composes the governed units only. `EntityTypeSource.owner` is a unit id, never `null`, and its messages say `unit <id>` where they said `plugin <id>` or `the app`.
- `apps/web/src/api/services/knowledge/entity-types.ts` is deleted and leaves the `manual` list in `.rocketflare.json`. The registration example it carried is now the header of `knowledge/types.ts`, as a domain's.
- The `lookup_facts` tool's description of `type` names a prefixed example, and the document viewer's empty state says a domain or plugin registers the types.
- Stored rows are not rewritten. Plugins already had to prefix, so they are unaffected.

## How to apply

- If `APP_ENTITY_TYPES` in your copy is empty, take the files and delete `entity-types.ts`; there is nothing else to do.
- Otherwise, move each type into the domain that owns it (`knowledgeEntityTypes` in its `defineDomain`), renamed `<domain id>.<name>`, and prefix every type its `refs` name. Then delete `entity-types.ts` and its line in the `manual` list.
- Rename the stored rows in one transaction, five statements per renamed type (here `customer` to `sales.customer`). The middle segment of `value_ref` (`<kind>:<type>:<id>`) is the fifth place a type is stored:

  ```sql
  BEGIN;
  UPDATE knowledge_entities SET type = 'sales.customer' WHERE type = 'customer';
  UPDATE knowledge_entities SET promoted_type = 'sales.customer' WHERE promoted_type = 'customer';
  UPDATE knowledge_facts SET entity_type = 'sales.customer' WHERE entity_type = 'customer';
  UPDATE knowledge_value_judgements SET entity_type = 'sales.customer' WHERE entity_type = 'customer';
  UPDATE knowledge_facts SET value_ref = regexp_replace(value_ref, '^([^:]+):customer:', '\1:sales.customer:') WHERE split_part(value_ref, ':', 2) = 'customer';
  COMMIT;
  ```

- Saved links to `/knowledge/entities/customer/<id>` and the entity cards in old chat transcripts and run events keep the bare name, and now open on a 400.

## Conflicts to expect

`packages/kit-ai/src/knowledge/facts/internal/registry.ts` → the import of `./entity-types` and the `owner: null` entry go → keep any change of your own to the composition, drop both.

## Verify

- `pnpm test config packages/kit-ai/tests/config/knowledge-entity-types.test.ts` passes, and so does the installed set in it.
- No row keeps a bare type: `SELECT count(*) FROM knowledge_facts WHERE entity_type NOT LIKE '%.%'` and the same over `knowledge_entities.type` answer 0.
