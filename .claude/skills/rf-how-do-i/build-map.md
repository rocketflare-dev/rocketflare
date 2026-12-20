# The build map: tickets, briefs and the maps that recur

The loop is the root `KIT.md`, "How to build". This file is for a map with more than one ticket.

Contents: [The map file](#the-map-file) · [Sizing a ticket](#sizing-a-ticket) · [A brief](#a-brief) ·
[Running tickets together](#running-tickets-together) · [Maps that recur](#maps-that-recur)

## The map file

A scratch file outside the repository (`$TMPDIR/<app>-map.md`), so nothing commits it by accident. It is an
index: each answer lives in one place, and the map gives one line and where it is.

```markdown
# Destination
Members book shared equipment by the hour, and see which items are free on a given day.
# The person's rules
R1. A member can hold at most two bookings at once.
R2. An item under repair can't be booked.
# Decisions so far
- A booking can't overlap another of the same item (decided: the request is silent; said in the report)
# Tickets
- [ ] server half of bookings: routes, overlap check, R1, R2, API tests (blocked by: contract)
- [x] contract: bookings schemas and tables
# Not yet clear
- whether an item can be booked for several days
# Out of scope
- charging for a booking
```

**The person's rules live only here.** Copy each one in their words, numbered, never paraphrased into a
separate spec: a brief names the lines it covers, and a rule left out of every brief is never built.
A rule in a later answer from the person joins the list the same way.

**Ticket or not yet clear?** Whether you can state the question or the work precisely now, not whether
you can answer it now. A precise but blocked piece is a ticket with `blocked by`.

## Sizing a ticket

One subagent's work, finishing well inside its context: a layer half of one domain (server or UI), one
agent, one migration, one bug. Bigger is two tickets with a contract between them. A server half whose
parts share only the contract (the records' routes, and an import or an agent that writes them) is two
tickets that run together: one long ticket is the build's slowest path. A question about the kit
is a ticket of its own, never a reason to read source yourself.

## A brief

A subagent knows only its brief. Write each one with:

- **The goal and the destination's one line**, and what is out of scope
- **The rules it covers**, copied from the map with their numbers. Each has a test whose name starts
  with its number (`R2: an item under repair can't be booked`)
- **The contract**: the files it builds against (`packages/shared/src/<domain>/`, the tables), which it
  does not change; a change it needs comes back to you
- **What to read, by path, and only that**: its rules (`.claude/rules/kit/<layer>.md`), the example file
  per need (`.claude/rules/kit/domains.md`, "One example file per need"), `docs/kit-sdk/llms.txt` for a
  name's signature
- **How to work**: write files with Write and Edit, so the guard refuses an edit to a generated file and
  the rules for the paths it touches load in its own context; check its work with its own tests,
  `pnpm gate lint typecheck` and, for a domain, the unit check, never the full gate; never edit the app's
  lists (`src/app.ts` and its twins)
- **What to report**, under 200 words: the files written, the tests run and their result, each rule's
  number with its test or why it is not built, the decisions it took, anything it could not do

**The model**: Haiku for a lookup, Sonnet for a ticket whose contract is complete, your own model for a
judgement (an agent's prompt, a security choice, a design question).

## Running tickets together

- Start every unblocked ticket in one message; wait for all before integrating
- Two tickets never write the same files. The app's lists, the contract and the migration are yours
- A subagent that finds the contract wrong reports it; you change the contract, then re-brief
- After a compaction, re-read the map, not the guides

## Maps that recur

- **A new app from an order**: the rename and examples removal (one subagent, first: everything waits on
  it) beside one Haiku question per feature, while you draft the contract from the order in your scratch
  folder (the rename rewrites names in the tree) and move it in when the rename lands; then the server and
  UI halves together, with the brand (colours, logo, wording) beside them; then integrate. Each feature the
  order names is its own contract and pair of halves
- **A new domain in an existing app**: the contract, then the halves, then integrate
- **A change to an existing feature**: a question ticket ("where does X happen, what tests cover it"), then
  one build ticket, or a contract change first when the shape changes
- **A bug**: a question ticket that reproduces it with a failing test, then a fix ticket
- **A kit upgrade**: `/rf-upgrade`; its report's items are the tickets
- **A question from the person**: question tickets only; the answer is the report
