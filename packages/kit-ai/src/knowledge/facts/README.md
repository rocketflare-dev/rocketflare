# kit-ai: knowledge facts (`knowledge/facts/`)

Typed facts read from documents, attached to the app's rows or to staging entities, behind the
organisation's `knowledge-facts` flag. How it works: `docs/CONCEPTS.md` §9, "Knowledge facts". A new
entity type is a unit's (`EntityTypeRegistration` in `types.ts` is the template), named
`<unit id>.<name>`.

## Extraction

- **The model proposes, code decides.** The quote, the value, each date, the entity and the state are
  settled in code, and a candidate that fails any of them is dropped, never repaired. Check a section's
  candidates together before writing: two values for one entity, key and window are both dropped
- **No string rules for meaning.** Whether two names or two values are the same is a question for the
  decision model (`judge.ts`), never an alias list, a normaliser or a language rule. Act only on a
  confident answer; anything less keeps the literal rule. A closed set is a `z.enum` in the type
- **Dates resolve in code against the document's date** (`dates.ts`), never by the model. An unparseable
  one drops the fact. Numeric dates are day first. Add a test for every phrase you teach it
- **Nothing here writes a domain column.** A fact about a domain's row points at it; acting on it is a
  person's job
- **The prompt and the judge see facts from tenant-visible documents only** (`promptScope`), and only such
  a document adds an alias: what they produce is shown to readers who cannot open a restricted one
- Check `knowledgeExtractionAllowed` before each document. The daily cap defers the job to the next day; it
  never fails it

## Replacing and removing

- **Re-extraction replaces a document's facts through `removeDocumentFacts`**, which also repairs the facts
  they disagreed with. Never delete a `documents` row and leave its facts to the cascade:
  `deleteDocumentsWithFacts`
- **A person's decisions survive.** A confirmed or rejected fact is kept and reused when the new reading
  matches it. Keep them in the table, never in memory: a retried run must find them
- `remove.ts` stays apart from extraction, so the ingest path does not import the model code

## Reading

- **A fact is read through its document.** Every read joins `documents` and ANDs
  `visibleDocuments(scope)`; never read `knowledge_facts` alone for a person or a model. A hidden fact is
  a 404
- **A hidden fact leaves no trace in a visible one.** Filter `conflicts_with` with
  `visibleConflictsSql`, and use `stateInViewSql` wherever SQL filters on state: a fact in conflict with,
  or superseded by, only hidden facts reads as its restored state
- A resolver or a mention finder gets a full-access scope and keeps its tenant. The Promote picker passes
  the reader's scope
- **Linking and searching are different questions.** The resolver must not let part of a name win; the
  picker may. Never link a mention with the picker's search
- Which side of a disagreement leads is derived (`preferredFact`), never stored

## Review (`internal/review.ts`, `facts-admin.ts`)

- The flag is checked first (404), from `auth.features`, then the ability, then the raw id
- An action touches only facts its reviewer can see. The exception is `reject`, which unlinks the fact
  everywhere
- **`prefer` rejects the other side, it never supersedes it**: superseded means true for an earlier window,
  and would come back
- Merge and promote decide shared keys again (`recomputeKey`), never copying states across
- **Nudge after the commit, through `internal/notify.ts`.** `knowledge-review-count` goes only to the
  reviewers concerned: every member has that badge mounted. Extraction reads those reviewers before it
  removes the old reading, and again after
