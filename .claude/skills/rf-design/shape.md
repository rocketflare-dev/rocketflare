# The shape questions

These are the topics `rf-design` §2 walks, in this order. Each one is a decision the kit makes
cheap now and expensive after the first screens. For each one:
- ask the question in their words;
- give your recommendation, with its reason;
- record the options weighed and what each would cost on this kit.

"Don't know yet" goes to fog, with who answers it and by which stage.

## 1. Organisations: who is kept apart from whom

### First: where does this go?

Ask this before anything about organisations, because its answer decides whether the rest of the
design is a new app at all. It has two forms.

**In an app that already exists** (`.rocketflare.json` has an `app` block, or `apps/web/src/app.ts`
lists a domain): "Is this a new domain in the app you already have?" Recommend yes. The people,
organisations, roles, sign-in, knowledge base, agents and audit trail are already there, and an
agent can work across both processes in one run. A **no** needs one of these
reasons and a sentence of evidence:
- a separate trust or customer boundary that organisations cannot express;
- a regulatory or data-residency boundary;
- a high-risk component that needs its own blast radius (a card vault is the precedent);
- a named platform limit a domain cannot live within: Worker CPU or bundle size, a binding count,
  a different `compatibility_date` or runtime.

A plugin is not the answer for their own process either. It is only for a capability other apps
will install (`docs/CONCEPTS.md` §16 and §20).

This is guidance, not a gate. If they choose a new copy with none of the reasons, record the
reason as "no listed reason" and their words, so a later reader sees it was a choice. Then go on:
for a new domain, the rest of this file covers only what the domain changes (its roles, words,
money and integrations). Organisations and where it runs are already decided.

**In a fresh app under `/rf-start`:** "Which domains does the app start with?" A domain is one
process with its own things and rules: purchase orders, leave requests. Name the first two or
three in their words, and which stage each arrives in. Ask the reverse question as well: "Is this
really a new business, or a process of an app you already run?" If it is the second, stop and
suggest running `/rf-design` in that app instead.

Write the answer to `docs/design/boundaries.md`, one section per domain:

```markdown
## <domain id>

- **Decision:** a domain of this app | a new copy | a plugin
- **Reason:** <one or two sentences in their words; for a new copy, the listed reason and its
  evidence, or "no listed reason">
- **Depends on:** <the other domains and installed plugins it reads from or writes through, or "none">
- **Rejected:** a new app, because <…>; a plugin, because <…>
```

The domain id is the code name (`^[a-z][a-z0-9-]*$`, never `core`, `kit` or `app`), and
**Depends on** becomes its `dependsOn` list in `defineDomain`. A section is never deleted: a
decision that changes gains a dated line under it.

### Who is kept apart

**Ask:** "Who are the businesses or groups using this, and must any of them be unable to see each
other's information?"

The kit's unit of separation is the **organisation**. Every row belongs to one, every query is
filtered by it, and a test fails any table that isn't (`docs/CONCEPTS.md`, tenancy). Crossing that
line is deliberately hard. So the number of organisations, and what must cross between them, is the
most expensive decision in the design. Weigh it explicitly, and draw it as `diagrams/shape.svg`.

| Shape id | Shape | Fits | Costs on this kit |
|---|---|---|---|
| `single` | One organisation, `TENANCY_MODE=single` | An internal tool for one business | Least of all. Everyone auto-joins the one organisation. `docs/ADAPTING.md` §5 is the recipe |
| `saas` | One organisation per customer, `TENANCY_MODE=multi` | A product sold to unrelated customers, who never share data | What the kit is built for: sign-up, invitations, roles and per-organisation feature flags |
| `one-org-teams` | Several co-operating businesses as ONE organisation, separated by groups and permission rules | Businesses one owner controls, sharing most facts | No sharing layer: shared totals are reports over one set of rows. But separation rests on permission rules a senior role can outrank, so it's weak for privacy-sensitive data |
| `one-org-partners-outside` | One organisation that owns the app. Partners keep their own systems and reach a narrow API with their own key | One business at the centre, with partners who need only a slice | Little work. The partners' screens are not in this app |
| `org-per-business-exchange` | One organisation per business, joined by an exchange that copies only the agreed facts | Partners who must stay separate (replaceable operators, regulated or children's data) | The most work. The kit has no sharing pattern yet (a known gap), so the exchange, consent between organisations, API keys scoped to one contract, per-key limits and the seed order are all the app's. Budget most of a stage for it |

Reading other organisations' rows directly is not an option. It breaks the isolation the kit exists
to keep, and it is the shortcut an agent reaches for first, so name it as ruled out.

**Recommend** the cheapest shape that meets their real separation needs. When they pick
`org-per-business-exchange`, write down the requirement that forces it (who must not see what, and
why). That requirement is the thing to re-check if the cost grows. Record the decision in
`design.json` `tenancy`.

Also settle **who may join**: `SIGNUP_MODE` is `open`, `invite_only` or `approval`, and
`BOOTSTRAP_ADMIN_EMAILS` names the first admin.
- **An internal tool or a closed group of businesses:** recommend `invite_only`.
- **A product people sign up to themselves:** recommend `open`.
- **Self sign-up that someone vets:** `approval`.

Ask about **single sign-on** only if their staff already sign in to work with Google, Microsoft or
another identity provider (`SETUP.md` 2.3b). Otherwise magic links are the default, and they need
nothing set up. Record both in `design.json` `signup`.

## 2. People, roles and words

**Ask:** "Who uses it day to day, and what can each of them do that the others can't?"

The kit's roles are owner, admin and member in each organisation, plus `support`, a role the
platform grants its own staff that the customer can see. A global admin is a platform-wide flag,
not a role in an organisation. Groups sit inside an organisation. Map each kind of person onto a
kit role first. Where the three aren't enough, the app has three tools, each app data
(`docs/ROLES.md`):
- **change what a kit role may do**: take something away from members, limit them to their own
  runs or to named agents, hide roster fields, or let admins administer without reading restricted
  content;
- **add a role of its own**: a label, a rank and the kit role it starts as (`like: 'member'` or
  `'admin'`), then what it may do differently;
- **a group**: for which records a person sees, or who is admin inside one domain.

**Then ask the role question:** "For each kind of person, is there anything a member (or an admin)
can do today that they must not, or anything they must do that the kit's role can't?" Walk the kit's
member through it in their words: invite people, see who is in the organisation and their emails,
read API keys and activity (no), start any agent, read every document, add documents, read AI
settings. Settle what is not negotiable before they plan around it: the owner always governs the
organisation, `support` can only be narrowed, and "a member sees only their own documents" is not
expressible yet. Record:
- the role name they will see on screen;
- the kit role underneath, or `new` with the role it is `like`;
- what it may do differently from that role, one line per subject (or "nothing").

A screen word for a BUILT-IN role ("Manager" for admin) has no setting yet: the badge keeps the
kit's label. Say so, and record it as an open question, or make it an added role.

Then the **glossary**. Collect the trade words they use for things, actions and places: a folio,
not a bill; a reservation, not a booking; "Business", not "Organisation". For each word, record:
- the screen word;
- its meaning;
- the kit word it replaces;
- the code name, which stays unchanged.

Words decided now go into one terms module per domain from Stage 1. Words decided after the
screens exist mean a pass over every screen, the kit's included, because they are scattered
string literals by then. The kit has no catalogue for its own
fixed words yet (Organisation, Members, API keys). List those in the glossary too, as "kit screens
to reword", so the stage that touches them knows.

**People outside every organisation.** Ask whether anyone uses the app without working for one of
the organisations: guests, patients, parents, a partner's system. The kit has no identity for
them (a known gap). Recommend the narrowest access that works:
- **nothing**, if they never touch the app;
- **a private link** scoped to one record (a stay, an order), for a person;
- **an API key** of the organisation they deal with, for a system, with what it may call written
  down.

Making them members of an organisation gives them that organisation's screens. Recommend it only
when that is the intent. Record each in `design.json` `outsiders`.

## 3. AI: on or off

**Ask:** "Should this app have AI features: chat, agents, searching your documents?"

The kit ships chat, agents and knowledge search. Locally they run on Workers AI, which needs a
Cloudflare login and no key. Setup with `--offline` turns that off, and they answer 503 until a
login or a provider key exists, so an offline setup says nothing about whether the app wants AI.
Ask anyway. If the answer is **off**, write `"ai": "off"`, and add a Stage 1 "Done when": "the
demonstration screens (Chat, Agents, Knowledge, Search) are hidden" (from everyone, unless they
want them kept for some roles). The kit doesn't yet have one switch for
this. Hiding them takes a small guard over the nav and routes, and the design should say so.
Chat and the knowledge base can also leave the app whole, with `pnpm examples remove feature-chat`
and `feature-knowledge` (`docs/ADAPTING.md` §2); the design says which, and in which stage.

If **on**, ask what the AI does for them, and in which stage. A vague "AI everywhere" becomes fog.

## 4. Money and numbering

**Ask:** "Does the app take, split, or report money? Does anything need a sequence number, like
invoices or receipts?"

The kit has no money code. If the answer is yes, record:
- the currency;
- when amounts are rounded (each purchase, each night, each invoice);
- the rounding rule;
- the taxes by name and who sets their rates;
- whether numbers must be gap-free;
- whether anything is ever deleted, rather than reversed.

Amounts are integer minor units (cents) and never floats. Write a worked example with real figures
from them, and it becomes Stage N's first test. Rates and laws you don't have are fog, never
guesses.

## 5. What must also be true (non-functional)

Ask about each of these briefly, and record a requirement or "no special need":
- **Accessibility:** keyboard-only use, screen readers, and anyone with low vision among the users.
- **Usability:** who is least comfortable with screens, and on what device.
- **Performance:** the slowest screen they'd accept, against how much data in a year.
- **Privacy:** what personal data it holds (children's, health, payment), who may see it, and how
  long it is kept.
- **Time:** time zones, daylight saving, and a business day that ends after midnight.
- **Concurrency:** what must never happen twice (double booking, a payment taken twice).

Each one becomes a "Done when" in the stage that introduces it, not a document nobody reads.

## 6. Where it runs

**Ask:** "Is there any reason this can't run on Cloudflare: an IT policy, where the data must live,
an existing host?"

The kit is designed for Cloudflare, and there is no supported way to run it elsewhere. If they
must run somewhere else, the answer is to start from **Rocketpod**
(https://github.com/rocketflare-dev/rocketpod), the container fork in the same organisation, not
this kit. Say plainly that it often lags behind Rocketflare in features, and check its changelog
for the capabilities the destination needs. Record the choice as a decision. If it's only a
"what if", record it as fog for the owner and carry on. `docs/DEPLOY.md` "Running somewhere other
than Cloudflare" is the page to point them at.

## 7. Who owns it and how it is licensed

**Ask:** "Who owns this app, by legal name, and may anyone else use its code?"

The kit's code is MIT-licensed, and its notice must stay with the app. The app's own code is
theirs. Recommend **all rights reserved**, unless they mean to publish it. Record
`owner.legalName` and `owner.licence` in `design.json`. `rf-adapt` writes the app's own `LICENSE`
from these answers and keeps the kit's notice in `LICENSES/kit-MIT.txt`.

## 8. What it connects to, and what already exists

**Ask:** "What other systems does it need to talk to: email, calendars, accounting, files, a
partner's system?"

Run `pnpm plugin list --available` once and match each system, and each sizeable capability from
the destination, against it:
- **A match:** "install `<id>` at Stage N", in `design.json` `plugins`.
- **No match:** built in the app as a domain, in the stage that first needs it. A domain holds this
  app's own concepts and logic.
- **Build as a plugin only** for a reusable capability that works across domains and across apps,
  meant to be installed in other apps. A plugin is the format for sharing, and its packaging costs
  a builder time they don't need to spend on their own domain.

For a commercial plugin, the catalogue names its licence terms. Their use is a question for the
owner, so record it as fog until answered.

Each system with no plugin gets:
- what crosses (which data, in which direction);
- how often;
- who holds the credentials.

Unknowns here are fog that blocks the stage that needs them.

**Ask** of each domain built in the app: "Does it produce PDFs, sign XML, render pages or documents,
or carry a large reference dataset?" Such a dependency is loaded on the path that uses it, never
at the top of the domain's server code, where every Worker start pays for it
(`.claude/rules/kit/worker-startup.md`). Note it in the domain's section of the design, with the
route or job that needs it.
