# kit-ai: knowledge facts (`knowledge/facts/`)

Typed facts read from documents, attached to the app's rows or to staging entities, behind the
organisation's `knowledge-facts` flag. Known gaps: `docs/CONCEPTS.md` §9. A new
entity type is a unit's (`EntityTypeRegistration` in `types.ts`); how to design one:
`.claude/rules/kit/knowledge-facts.md`.

## Extraction

- **The model proposes, code decides.** The quote, the value, each date, the entity and the state are
  settled in code, and a candidate that fails any of them is dropped, never repaired. Check a section's
  candidates together before writing: two values for one entity, key and window are both dropped
- **No string rules for meaning.** Whether two names or two values are the same is a question for the
  decision model (`internal/judge.ts`), never an alias list, a normaliser or a language rule. Act only on a
  confident answer; anything less keeps the literal rule. A closed set is a `z.enum` in the type
- **Dates resolve in code against the day the document was written** (`documents.written_at`, `dates.ts`), never by the model. An unparseable
  one drops the fact. Numeric dates are day first. Add a test for every phrase you teach it
- **Nothing here writes a domain column.** A fact about a domain's row points at it; acting on it is a
  person's job
- **The prompt and the judge see facts from tenant-visible documents only** (`promptScope`), and only such
  a document adds an alias: what they produce is shown to readers who cannot open a restricted one
- Check `knowledgeExtractionAllowed` before each document. The daily cap defers the job to the next day; it
  never fails it
- **A stored document is read on request through `unread.ts`**: claimed in one statement, so nothing is
  paid for twice. Every way a reading ends marks the document read or lets go of the claim. The mark holds
  the model and the fact types (`readingWith`), so changing either makes a document unread; whatever else changes
  what a reading gives belongs in it. "Read again" is a claim that also spoils the mark, never a second path

## Replacing and removing

- **Re-extraction replaces a document's facts through `removeDocumentFacts`**, which also repairs the facts
  they disagreed with. Never delete a `documents` row and leave its facts to the cascade:
  `deleteDocumentsWithFacts`
- **A person's decisions survive.** A confirmed or rejected fact is kept and reused when the new reading
  matches it, or misses it in text already read; only new text removes one. Keep them in the table, never in memory: a retried run must find them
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
- **`value_ref` names an entity, so whatever moves an entity moves it too** (`moveFacts`), and decides
  again each key whose sides now name one entity. A fact that names an entity makes it visible to that
  fact's readers, as one about it does
- `lookup_facts` follows a reference backwards one hop (`referencedBy`). Read a conflict's other sides even
  when they name somebody else, or one side reads as undisputed
- Which side of a disagreement leads is derived (`preferredFact`), never stored

## Review (`internal/review.ts`, `facts-admin.ts`)

- The flag is checked first (404), from `auth.features`, then the ability, then the raw id
- An action touches only facts its reviewer can see. The exception is `reject`, which unlinks the fact
  everywhere
- **`change` never overwrites** (`fact-change.ts`): the typed value is a fact of its own (`source_kind`
  `person`, no quote), and every current value the person can see is set aside. It is read through a
  document it was changed from, so it is no wider seen than what it replaced
- **A person's value is not its document's.** Whatever reads, counts, redates or removes the facts FROM a
  document leaves out `source_kind = 'person'`; deleting that document moves the value first (`remove.ts`)
- **Every action stamps `decision` on each fact it touches** (`decisionSql`, `setAside`): what it was, for
  `undo`. A new action that forgets it cannot be undone
- **`prefer` rejects the other side, it never supersedes it**: superseded means true for an earlier window,
  and would come back
- **`replace` supersedes the other sides and stores no end on them**: `validToSql(scope)` reads it from the
  replacement, only for a reader who can open that document. Never select or filter on `valid_to` alone. The
  day a person gave (`valid_from_set`) outlives a re-reading
- Change a document's date through `redateDocument`: it moves the facts' `observed_at` and makes the document
  unread. A reading that began under the old date never marks it read
- Merge and promote decide shared keys again (`recomputeKey`), never copying states across
- **Nudge after the commit, through `internal/notify.ts`.** `knowledge-review-count` goes only to the
  reviewers concerned: every member has that badge mounted. Extraction reads those reviewers before it
  removes the old reading, and again after
