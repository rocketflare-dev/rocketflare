---
paths:
  - "**/entity-types.ts"
  - "**/*entity-type*.test.ts"
---

# Designing facts read from documents

A unit declares what the knowledge base may know as **entity types**: the things facts are about, and the
keys each may have. The declaration is the whole configuration. A model reads every new or changed
document against it, and code checks each answer against its schemas. Never write an extraction job, a
prompt or a column the model fills in.

Put them in the domain's `server/entity-types.ts` and list them in its `knowledgeEntityTypes`. Copy
`packages/plugin-example-feature/src/knowledge/entity-types.ts`.

## Before you write a key

Read ten of the organisation's real documents, and write down the questions people ask of them. A key
earns its place when all four hold:

- somebody asks for it, or would act when it changes
- the documents state it, in words a quote can hold. Nothing is worked out: no totals, counts, sentiment
  or summaries
- it has one value at a time for one thing. What repeats (visits, invoices, complaints) is a table, a
  tool, or a type of its own
- the app does not already hold it as the truth. What people edit in a form belongs in the row, where a
  fact could only disagree with it

Start with three to six keys on one or two types. Every key adds to each section's prompt, to the review
list and to the cost. Search already answers anything that is not a key.

## The type

- **`table` and `labelColumn` when the app has the rows**, so a mention links to the row and its page. Add
  `aliasColumns` for trading names and short names: a name the table does not know becomes a separate
  entity that a person has to merge
- **No `table`** for something only documents mention. It lives as a named entity until somebody links it
- A thing known by a number or a code needs its own `resolve(name, scope)`. Filter by
  `scope.access.tenantId`
- `label` is what people read: "Customer", never the table's name
- Two types a reader could confuse ("Site" and "Property") split one thing's facts in two. Use one

## The keys

| The value is | Declare | Because |
|---|---|---|
| a day | `z.iso.date()` | "the end of March" is worked out in code from the document's date. Never `z.date()` |
| an amount | `z.number()`, the unit in the key: `monthly_fee_gbp`, `notice_days` | a key ending in a currency (`_gbp`, `_eur`, `_usd`…) is shown and typed as money; without a unit an annual total is read as a monthly fee |
| one of a known set | `z.enum([...])` in the documents' words | "Standard plan" and "standard" become one value instead of a disagreement |
| yes or no | `z.boolean()` | |
| a person, supplier or other thing | `z.string()` and `refs: { manager: '<id>.person' }` | "Priya" and "Priya Shah" are compared as people, and each gets a page |
| words | `z.string()` | the last resort: two wordings are compared by a model, and may go to a person. Never a description or a summary |

**The schema is also the form**: whoever presses Change on a fact gets a date picker, a list, a money or a
name field from it, and cannot save what the schema refuses.

**`.describe()` is the instruction the model follows for that key.** Say what the value is, its unit, whose
it is, and the near miss it is not:

```ts
monthly_fee_gbp: z
  .number()
  .describe('The fixed fee per month in pounds, ex VAT. Not a quarterly or annual total, nor a one-off'),
account_manager: z
  .string()
  .describe('The person at OUR company who looks after this customer. Not their own contact'),
```

Name a key for what is true, not for a document: `renewal_date`, never `date_in_contract`. A value that
changes needs no `current_` or `previous_` pair: a document's own dates and a person's answer keep the
history.

## What the kit does with them

- Two documents that differ go to **To review**, and answers cite both until a person settles it. A key that
  often disagrees is usually two keys, or an unclear description
- A document counts from the day it was written. An integration that indexes records passes that date
  (`writtenAt`), or everything looks as new as the sync
- A proposal or a draft says nothing about what is true, and the organisation itself is never an entity
- **A fact never writes a domain column.** Applying one is the domain's own action, behind an approval
- A fact is seen by those who may open its document. Its reviewer is whoever added the document, or the
  `reviewerUserId` it was indexed with

## Changing them later

- A changed key or description makes every document unread: an admin reads them again from Settings →
  Facts, which costs a model call per section
- A renamed key is a new key. What a person settled under the old one stays there, beside the new: rename
  before people have settled any

## Is it any good?

1. Turn facts on for one organisation (`SETUP.md` §2.5, with its daily cost cap first), upload ten real
   documents and open the entity's page
2. **A value is missing:** the description does not use the documents' words, or the document never names
   the thing. **It is the wrong value:** say in the description what it is not. **One thing appears twice:**
   add an alias column or `refs`
3. A type with a table has a test that it never finds another organisation's row:
   `packages/plugin-example-feature/tests/api/knowledge-entity-type.test.ts`
4. To measure it, write a corpus with a `facts.jsonl` of the right answers for your types, and run
   `knowledge · facts`: `.claude/skills/rf-evals/reference.md`, "Corpora"
