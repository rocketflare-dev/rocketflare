# The shape questions

The topics of SKILL.md §2, in order. For each: ask in their words, recommend with a reason, and record the
options and what each costs. "Don't know yet" is fog, with who answers it and by which stage.

Contents: [1 Organisations](#1-organisations-who-is-kept-apart-from-whom) ·
[2 People, roles and words](#2-people-roles-and-words) · [3 AI](#3-ai-on-or-off) ·
[4 Money](#4-money-and-numbering) · [5 Non-functional](#5-what-must-also-be-true-non-functional) ·
[6 Where it runs](#6-where-it-runs) · [7 Licence](#7-who-owns-it-and-how-it-is-licensed) ·
[8 Connections](#8-what-it-connects-to-and-what-already-exists)

## 1. Organisations: who is kept apart from whom

### First: where does this go?

**In an app that already exists** (`.rocketflare.json` has an `app` block): "Is this a new domain in the app
you already have?" Recommend yes: the people, roles, sign-in, knowledge and agents are already there. A **no**
needs one of these reasons and a sentence of evidence:

- a trust or customer boundary that organisations cannot express;
- a regulatory or data-residency boundary;
- a high-risk component that needs its own blast radius (a card vault);
- a named platform limit: Worker CPU or bundle size, a binding count, a different `compatibility_date`.

If they choose a new copy with none of these, record "no listed reason" and their words, and go on. For a new
domain, the rest of this file covers only what the domain changes. A plugin is only for a capability other apps
will install (`docs/CONCEPTS.md` §20).

**In a fresh app**: "Which domains does the app start with?" A domain is one process with its own things and
rules: purchase orders, leave requests. Name the first two or three in their words, and the stage each arrives
in. Ask too: "Is this really a new business, or a process of an app you already run?" If the second, stop and
suggest `/rf-design` in that app.

Write the answer to `docs/design/boundaries.md`, a section per domain:

```markdown
## <domain id>

- **Decision:** a domain of this app | a new copy | a plugin
- **Reason:** <in their words; for a new copy, the listed reason and its evidence, or "no listed reason">
- **Depends on:** <the domains and plugins it reads from or writes through, or "none">
- **Rejected:** a new app, because <…>; a plugin, because <…>
```

The id is the code name (`^[a-z][a-z0-9-]*$`, never `core`, `kit` or `app`). Never delete a section: a changed
decision gains a dated line.

### Who is kept apart

**Ask:** "Who are the businesses or groups using this, and must any of them be unable to see each other's
information?"

Every row belongs to one organisation, and crossing that line is deliberately hard, so this is the most
expensive decision in the design. Draw it as `diagrams/shape.svg`.

| Shape id | Shape | Fits | Costs on this kit |
|---|---|---|---|
| `single` | one organisation, `TENANCY_MODE=single` | an internal tool for one business | least: everyone joins it (`docs/ADAPTING.md` §5) |
| `saas` | one per customer, `TENANCY_MODE=multi` | a product for unrelated customers | what the kit is built for |
| `one-org-teams` | co-operating businesses as one organisation, separated by groups and permissions | businesses one owner controls, sharing most facts | no sharing layer, but a senior role can outrank the rules: weak for private data |
| `one-org-partners-outside` | one organisation; partners keep their systems and use a narrow API with a key | one business at the centre, partners who need a slice | little; partners have no screens here |
| `org-per-business-exchange` | one per business, joined by an exchange that copies only agreed facts | partners who must stay separate (regulated or children's data) | the most: the kit has no sharing pattern, so the exchange, consent and scoped keys are the app's. Budget most of a stage |

**Reading another organisation's rows directly is ruled out**: say so, because it is the shortcut an agent
reaches for first. Recommend the cheapest shape that meets the real need. For `org-per-business-exchange`,
write down the requirement that forces it.

**Who may join** (`SIGNUP_MODE`): `invite_only` for an internal tool or a closed group, `open` for a product
people sign up to, `approval` when someone vets them. `BOOTSTRAP_ADMIN_EMAILS` names the first admin. Ask about
**single sign-on** only if staff already sign in with Google, Microsoft or another provider (`SETUP.md` §2.3b);
magic links are the default.

## 2. People, roles and words

**Ask:** "Who uses it day to day, and what can each of them do that the others can't?"

Map each kind of person to a kit role: owner, admin or member of an organisation, or `support` for the
platform's staff. Then ask for each: "Is there anything this role can do today that they must not, or must do
and can't?" Walk the member through it: invite people, see who is in the organisation and their emails, start
any agent, read and add documents, read AI settings.

Where the roles are not enough, the app can, without a kit change (`docs/ROLES.md`):

- change what a kit role may do;
- add a role of its own: a label, a rank, and the role it is `like`;
- use a group, for which records a person sees or who is admin inside one domain.

Settle early what is not possible: the owner always governs, `support` can only be narrowed, "a member sees
only their own documents" is not expressible, and a built-in role's label has no setting (make it an added
role, or record it as open).

Record the role name on screen, the kit role underneath (or `new`), and what differs, a line per subject.

**The glossary.** Collect their trade words: a folio, not a bill; "Business", not "Organisation". Words decided
now go in one terms module per domain; decided later, they mean a pass over every screen. The kit's own fixed
words (Organisation, Members, API keys) have no catalogue: list those as "kit screens to reword".

**People outside every organisation** (guests, patients, a partner's system) have no identity in the kit.
Recommend the narrowest that works: **nothing**; **a private link** to one record, for a person; **an API key**
of the organisation they deal with, for a system. Membership shows them that organisation's screens.

## 3. AI: on or off

**Ask:** "Should this app have AI features: chat, agents, searching your documents?"

Ask even when setup ran `--offline`. **Off**: write `"ai": "off"` and a Stage 1 "Done when": the Chat, Agents,
Knowledge and Search screens are hidden. There is no single switch: it takes a guard over the nav and routes,
or `pnpm examples remove feature-chat` and `feature-knowledge` (`docs/ADAPTING.md` §2). **On**: what does it do
for them, and in which stage? "AI everywhere" is fog.

## 4. Money and numbering

**Ask:** "Does the app take, split, or report money? Does anything need a sequence number, like invoices?"

The kit has no money code. If yes, record the currency; when amounts are rounded, and how; the taxes by name
and who sets the rates; whether numbers must be gap-free; whether anything is deleted rather than reversed.
Amounts are integer minor units, never floats. Write a worked example with their real figures: it becomes the
stage's first test. Rates and laws you don't have are fog.

## 5. What must also be true (non-functional)

For each, a requirement or "no special need":

- **Accessibility**: keyboard only, screen readers, low vision.
- **Usability**: who is least comfortable with screens, and on what device.
- **Performance**: the slowest screen they would accept, with how much data after a year.
- **Privacy**: what personal data it holds, who may see it, how long it is kept.
- **Time**: time zones, and a business day that ends after midnight.
- **Concurrency**: what must never happen twice.

Each becomes a "Done when" in the stage that introduces it.

## 6. Where it runs

**Ask:** "Is there any reason this can't run on Cloudflare: an IT policy, where the data must live, an existing
host?"

The kit runs only on Cloudflare. If it must run elsewhere, start from **Rocketpod**
(https://github.com/rocketflare-dev/rocketpod), the container fork, whose features often lag: check its
changelog (`docs/DEPLOY.md`, "Running somewhere other than Cloudflare"). A "what if" is fog.

## 7. Who owns it and how it is licensed

**Ask:** "Who owns this app, by legal name, and may anyone else use its code?"

The app's code is theirs; the kit's MIT notice stays with it. Recommend **all rights reserved** unless they
mean to publish. Record `owner.legalName` and `owner.licence`.

## 8. What it connects to, and what already exists

**Ask:** "What other systems does it need to talk to: email, calendars, accounting, files, a partner's system?"

Match each against `pnpm plugin list --available`:

- **A match**: "install `<id>` at Stage N". A commercial one's licence terms are a question for the owner: fog
  until answered.
- **No match**: a domain of this app, in the stage that first needs it. A plugin only when other apps will
  install it.

For each system with no plugin: what crosses and in which direction, how often, who holds the credentials.

**Ask** of each domain: "Does it produce PDFs, sign XML, render documents, or carry a large reference dataset?"
Note it in the domain's section: that code is loaded where it is used, never at start-up.
