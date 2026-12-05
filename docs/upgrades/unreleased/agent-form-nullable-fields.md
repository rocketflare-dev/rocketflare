---
breaking: false
migrations: []
areas: [ui]
touches_surfaces: []
requires_surfaces: []
manual: false
---

## What changed

An agent whose input has a nullable field now gets the generated run form instead of the JSON textarea, and a nullable field left empty is sent as `null`.

- zod writes `.nullable()` as `anyOf: [X, { type: 'null' }]` and `.nullish()` on a primitive as `type: [X, 'null']`. `fieldsFromJsonSchema` refused both, and because it refuses a whole schema rather than one field, a single nullable input cost the agent its form.
- A field-or-null pair is now read as the field X, with the pair's own `title`, `description` and `default` kept, `required: false` and a new `FieldSpec.nullable`. `submittableValues` sends an empty nullable field as `null`. Every other `anyOf`, and a nullable object or array, still falls back to the JSON textarea whole.
- Behaviour an app could notice: such an agent's run form changes from the JSON box to fields, and the run summary labels its values.

## How to apply

- Take `packages/kit-ui/src/components/agents/fields/internal/schemaFields.ts` (`pages/agents/fields/schemaFields.ts` before the thin-pages move in this release) and the new `packages/kit-ui/tests/config/schema-fields-nullable.test.ts`.
- An app that registered a hand-written form, or changed an input from `.nullable()` to `.optional()`, only to avoid the JSON textarea can drop the form or restore the nullable.

## Conflicts to expect

`schemaFields.ts` → `fieldFrom` unwraps the pair first and `submittableValues` gains the `null` branch → keep the copy's own field types, take both changes.

## Verify

- `pnpm test config packages/kit-ui/tests/config/schema-fields-nullable.test.ts` passes.
- An agent with a `.nullable()` input field opens with a form in the Run dialog.
