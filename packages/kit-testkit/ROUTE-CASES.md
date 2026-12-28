# Route conformance cases

<!-- Written by packages/kit-testkit/tests/config/route-cases.test.ts (ROUTE_CASES_WRITE=1): do not edit. -->

Every case of the route conformance suites (`@rocketflare/kit-testkit/conformance/routes/…`),
by the key an app writes in `RouteHost.waive` to waive it: `<contract> <case id>`. What a
case guards decides whether it may be waived (`src/conformance/waivers.ts`): a behaviour case
with a reason; a permission case only with `{ reason, replacedBy }`, naming the app’s own test
that proves the route’s new rule; an authentication or tenant-isolation case never.

Every `signed-in` and `session` route also has a generated case,
`<contract> <route id>:sign-in` (no credentials is 401) and, for a `session` route,
`<contract> <route id>:session-only` (an API key is 401): authentication, never waived.

A case id is a public name: a renamed case keeps its old key working for one release
(`ROUTE_CASE_ALIASES` in `src/conformance/routes/cases.ts`).

## route:access

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:access Q1` | behaviour | with a reason | access.create: 201 with the pending request |

## route:activity

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:activity A1` | behaviour | with a reason | activity.list: a page of events parses |
| `route:activity A2` | permission | with a reason and the app’s replacement test | activity.list: a member is refused, 403 |

## route:admin

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:admin X1` | behaviour | with a reason | access requests: listed; one decided; an unknown one is 404 |
| `route:admin X2` | behaviour | with a reason | organisations: listed and read, suspended, bound; unknown is 404 (single mode: bound is 404) |
| `route:admin X3` | behaviour | with a reason | support: entered and left, each the session; an unknown organisation is 404 |
| `route:admin X4` | behaviour | with a reason | organisations: deleted, 204; an unknown one is 404 (single mode: 404) |
| `route:admin X5` | behaviour | with a reason | people: listed and read, the flag set, unblocked; unknown is 404 |
| `route:admin X6` | behaviour | with a reason | flags: listed, updated, overridden and cleared; an unknown flag is 404 (single mode: overrides 404) |
| `route:admin X7` | permission | with a reason and the app’s replacement test | every route: a signed-in person who is not a global admin is 403 |

## route:agents

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:agents G1` | behaviour | with a reason | agents.list: the agents parse |
| `route:agents G2` | permission | with a reason and the app’s replacement test | agents.inventory: an admin reads it, a member is refused 403 |
| `route:agents G3` | behaviour | with a reason | agents.runs.start: 202 with the run to poll |
| `route:agents G4` | behaviour | with a reason | agents.runs.batch: 202 for a batchable agent, 400 for an exclusive one |
| `route:agents G5` | behaviour | with a reason | agents.runs.list: a filtered page of runs parses |
| `route:agents G6` | behaviour | with a reason | agents.runs.timeline: a run’s timeline parses; an unknown run is 404 |
| `route:agents G7` | permission | with a reason and the app’s replacement test | agents.audit.export: every NDJSON line parses; a member is refused 403 |
| `route:agents G9` | behaviour | with a reason | agents.runs.start: no run engine is 503 agent_runs_not_configured |
| `route:agents G10` | behaviour | with a reason | <route id>: a run parses; an unknown one is 404 |
| `route:agents G11` | behaviour | with a reason | agents.runs.cancel: the run parses; an unknown one is 404 |
| `route:agents G12` | behaviour | with a reason | agents.runs.interrupts.resolve: once; again 409; a bad answer 400 |
| `route:agents G13` | behaviour | with a reason | agents.runs.steering: 201 with the note’s event |
| `route:agents G14` | behaviour | with a reason | agents.stats and agents.interrupts.list: both parse |
| `route:agents G15` | permission | with a reason and the app’s replacement test | agents.autonomy: an admin sets and removes a limit; a member is 403 |
| `route:agents G16` | behaviour | with a reason | agents.runs.agui: the projection parses; an unknown run is 404 |
| `route:agents G17` | behaviour | with a reason | agents.runs.agui.stream: a settled run’s frames parse, ending on a terminal |
| `route:agents G17b` | behaviour | with a reason | agents.runs.agui.stream: unknown run 404, bad cursor 400, before a frame |

## route:ai

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:ai A1` | behaviour | with a reason | <route id>: a member reads it |
| `route:ai A2` | permission | with a reason and the app’s replacement test | ai.config.upsert/delete: 201 then 200 for an admin, 204 to delete; a member 403 |
| `route:ai A3` | permission | with a reason and the app’s replacement test | ai.config.test: a verdict for an admin; a member 403 |
| `route:ai A4` | permission | with a reason and the app’s replacement test | ai.agent-models: an admin pins and reverts a model; a member 403 |
| `route:ai A5` | permission | with a reason and the app’s replacement test | ai.prompts: an admin overrides and clears a prompt; a member 403 |
| `route:ai A6` | permission | with a reason and the app’s replacement test | ai.usage.summary: an admin reads it; a member 403 |
| `route:ai A7` | permission | with a reason and the app’s replacement test | ai.knowledge: an admin reads and sets it; a member 403 |

## route:auth

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:auth U1` | authentication | never | auth.cli: a signed-out browser is redirected within the app |
| `route:auth U2` | authentication | never | auth.cli: a redirect_uri that is not a loopback callback is 400 |
| `route:auth U3` | behaviour | with a reason | auth.session: the session parses, with its packed rules |
| `route:auth U4` | tenant-isolation | never | auth.select-tenant: the chosen organisation’s session; another’s is 403 (single mode: 404) |
| `route:auth U5` | authentication | never | auth.logout: the session ends and its cookie is cleared |
| `route:auth U6` | behaviour | with a reason | auth.methods: public, and the answer parses |
| `route:auth U7` | authentication | never | auth.cli-confirm: the loopback URL; a non-loopback redirectUri is 400 |
| `route:auth U8` | authentication | never | auth.dev-login: the session, its cookie set |
| `route:auth U8b` | authentication | never | auth.dev-login: an address behind single sign-on is 403, naming the method |
| `route:auth U9` | authentication | never | auth.magic-link-request: 202 whatever the address |
| `route:auth U10` | authentication | never | auth.oauth-start: to the provider, the state cookie set |
| `route:auth U10b` | behaviour | with a reason | auth.oauth-start: a provider not configured is 404 |
| `route:auth U11` | behaviour | with a reason | auth.providers: the linked providers parse; unlinking one not linked is 404 |
| `route:auth U13` | authentication | never | auth.native*: what nobody declared or minted is refused as the contract says |
| `route:auth U14` | authentication | never | auth.logout-everywhere: the session ends and its cookie is cleared |

## route:budgets

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:budgets G1` | permission | with a reason and the app’s replacement test | budgets.overview: the targets parse; a member is refused, 403 |
| `route:budgets G2` | permission | with a reason and the app’s replacement test | budgets.set: the override; 403 for a member; 404 for an unknown key |
| `route:budgets G3` | permission | with a reason and the app’s replacement test | budgets.remove: 204; a member is 403 |

## route:chat

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:chat C1` | behaviour | with a reason | chat.conversations.list: a page parses |
| `route:chat C2` | behaviour | with a reason | chat.conversations.create: 201; no chat model is 503 ai_not_configured |
| `route:chat C3` | behaviour | with a reason | chat.conversations.get: the thread parses |
| `route:chat C4` | behaviour | with a reason | chat.conversations.messages.send: a stream to RUN_FINISHED; no model is 503 |
| `route:chat C5` | permission | with a reason and the app’s replacement test | chat.conversations.stats/compact: an admin reads and compacts; a member 403 |
| `route:chat C6` | behaviour | with a reason | chat.conversations.delete: 204 |
| `route:chat C8` | permission | with a reason and the app’s replacement test | chat.approvals: an ask that is not the caller’s is 404, to read, to answer and to continue |
| `route:chat C9` | behaviour | with a reason | chat.approvals: the caller reads, declines and continues their own ask |
| `route:chat C10` | permission | with a reason and the app’s replacement test | chat.contexts.open: a kind nobody registers is 404, and never an ordinary chat |
| `route:chat C11` | permission | with a reason and the app’s replacement test | chat.conversations.stop: a finished reply has ended; another member’s thread is 404 |

## route:documents

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:documents D1` | behaviour | with a reason | documents.list: a page of documents parses |
| `route:documents D2` | behaviour | with a reason | documents.search: hits parse; no embeddings provider is 503 |
| `route:documents D3` | behaviour | with a reason | documents.ingest: 201 new, 200 the same text again |
| `route:documents D4` | behaviour | with a reason | documents.retry: 202 for a failed document; an unknown one is 404 |
| `route:documents D6` | behaviour | with a reason | <route id>: an indexed document parses; an unknown one is 404 |
| `route:documents D7` | behaviour | with a reason | documents.content: no text yet is 409, converting or failed |
| `route:documents D8` | behaviour | with a reason | documents.facets: a member reads them |
| `route:documents D9` | behaviour | with a reason | documents.visibility: the owner sets it; an unknown document is 404 |
| `route:documents D10` | permission | with a reason and the app’s replacement test | documents.reembed: 202 for an admin; a member 403 |
| `route:documents D11` | permission | with a reason and the app’s replacement test | documents.contextualize: off is 404 feature_disabled (the cohort’s by override); on, 202 and a member 403 |
| `route:documents D12` | behaviour | with a reason | documents.delete: 204; an unknown document is 404 |
| `route:documents D14` | behaviour | with a reason | documents.written: the owner sets the date; an unknown document is 404 |

## route:domain-grants

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:domain-grants R1` | permission | with a reason and the app’s replacement test | domain-grants.list: the grants parse; a member is refused, 403 |
| `route:domain-grants R2` | permission | with a reason and the app’s replacement test | domain-grants.set: the grant; 403 for a member; 404 for an unknown unit |
| `route:domain-grants R3` | permission | with a reason and the app’s replacement test | domain-grants.remove: 204; a member is 403 |
| `route:domain-grants R4` | permission | with a reason and the app’s replacement test | domain-grants.update-settings: the settings; 403 for a member; 404 unknown |

## route:evals

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:evals E1` | behaviour | with a reason | evals.export: a run as a draft case parses |
| `route:evals E2` | behaviour | with a reason | evals.export: an unknown message or run is its 404 |
| `route:evals E3` | permission | with a reason and the app’s replacement test | evals.export: a member is refused, 403 |

## route:features

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:features F1` | behaviour | with a reason | features.list: the flags in effect parse |

## route:feedback

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:feedback B1` | behaviour | with a reason | feedback.list: a page of feedback parses |
| `route:feedback B2` | permission | with a reason and the app’s replacement test | feedback.list: a member is refused, 403 |
| `route:feedback B3` | permission | with a reason and the app’s replacement test | feedback.rate: 201 with the vote; an answer the member cannot read is 404 |
| `route:feedback B4` | behaviour | with a reason | feedback.mine: the member’s own votes parse |
| `route:feedback B5` | behaviour | with a reason | feedback.withdraw: 204 |

## route:groups

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:groups P1` | permission | with a reason and the app’s replacement test | groups.list: the groups parse; a member is refused, 403 |
| `route:groups P2` | permission | with a reason and the app’s replacement test | groups.get: a group parses; an unknown one is 404; a member is refused, 403 |
| `route:groups P3` | behaviour | with a reason | groups.mine: a member’s own groups parse |
| `route:groups P4` | permission | with a reason and the app’s replacement test | group types: list, create (201) and update parse; 403 for a member; 404 unknown |
| `route:groups P5` | permission | with a reason and the app’s replacement test | groups: create (201) and update parse; 403 for a member; 404 unknown |
| `route:groups P6` | permission | with a reason and the app’s replacement test | group members: added and removed; 403 for a member; 404 unknown |
| `route:groups P7` | permission | with a reason and the app’s replacement test | deletes: 409 while in use, 204 forced; 404 unknown; 403 for a member |

## route:health

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:health H1` | behaviour | with a reason | health.get: public, and the answer parses |

## route:home

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:home E1` | behaviour | with a reason | home.summary: the owner’s and a member’s summary parse |

## route:integrations

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:integrations N1` | behaviour | with a reason | integrations.overview and connections: what the owner reads parses |
| `route:integrations N2` | permission | with a reason and the app’s replacement test | integrations.update-installation: parses; 403 for a member; unknown is 404; dark is 404 |
| `route:integrations N3` | permission | with a reason and the app’s replacement test | integrations.connect: an API key connects with no credential in the answer; 403, 400, 404 as declared |
| `route:integrations N4` | permission | with a reason and the app’s replacement test | integrations.disconnect, test, remove: parse; 204; unknown and a member’s are 404; dark is 404 |
| `route:integrations N5` | tenant-isolation | never | integrations: another organisation cannot see, test, disconnect or remove a connection, 404 |
| `route:integrations N6` | permission | with a reason and the app’s replacement test | integrations: dark, the overview and the list are 404 feature_disabled |
| `route:integrations N7` | permission | with a reason and the app’s replacement test | integrations.mcp: the servers list parses for the owner and a member; the owner connects their own account; a member who may not use it gets 404; dark is 404 |
| `route:integrations N8` | permission | with a reason and the app’s replacement test | integrations.mcp management: policy and tools parse; every tool asks first; edit renames and moves it; a member gets 403; unknown is 404; removal is 204; dark is 404 |
| `route:integrations N9` | permission | with a reason and the app’s replacement test | integrations.mcp own tools: the owner reads their own connection’s tools, and a choice for a tool the server never listed is 400; another person, an unknown id and a dark deployment are 404 |
| `route:integrations N10` | permission | with a reason and the app’s replacement test | integrations.webhooks: the list parses (empty for a member too); an unknown delivery is 404; dark is 404 |
| `route:integrations N11` | permission | with a reason and the app’s replacement test | integrations.webhooks endpoints: the list parses (empty for a member too); an unknown endpoint is 404; dark is 404 |
| `route:integrations N12` | permission | with a reason and the app’s replacement test | integrations.outbound: the list and the log parse; an undeclared switch and an unknown delivery are 404; dark is 404 |

## route:invitations

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:invitations I1` | behaviour | with a reason | invitations.list: a page parses |
| `route:invitations I2` | permission | with a reason and the app’s replacement test | invitations.create: 201 with the invitation; a member is 403 |
| `route:invitations I3` | permission | with a reason and the app’s replacement test | invitations.bulk: each address answered; a member is 403 |
| `route:invitations I4` | permission | with a reason and the app’s replacement test | invitations.resend: the invitation; again at once 429; unknown 404; member 403 |
| `route:invitations I5` | permission | with a reason and the app’s replacement test | invitations.revoke: 204; unknown is 404; a member is 403 |
| `route:invitations I6` | behaviour | with a reason | invitations.pending: the invitee’s own invitations parse |
| `route:invitations I7` | behaviour | with a reason | invitations.details: public, parses; an unknown token is 404 |
| `route:invitations I8` | authentication | never | invitations.accept: the new session; an unknown token is 404 |

## route:keys

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:keys K1` | behaviour | with a reason | keys.list: the keys parse |
| `route:keys K2` | permission | with a reason and the app’s replacement test | keys.create: 201 with the plaintext; a member and an API key are 403 |
| `route:keys K3` | permission | with a reason and the app’s replacement test | keys.revoke: 204; unknown is 404; a member is 403 |

## route:knowledge

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:knowledge N1` | permission | with a reason and the app’s replacement test | knowledge: off, every route is 404 feature_disabled (the cohort’s by override) |
| `route:knowledge N2` | behaviour | with a reason | knowledge.review.list: a page of review items parses |
| `route:knowledge N3` | behaviour | with a reason | knowledge.facts.review: a fact settles and parses; an unknown one is 404 |
| `route:knowledge N5` | behaviour | with a reason | knowledge.entities, mentioned and document facts: each parses |
| `route:knowledge N6` | behaviour | with a reason | knowledge.entities.card: a card parses; an unknown entity is 404 |
| `route:knowledge N7` | behaviour | with a reason | knowledge.entities.merge: merges and parses; again is 409 |
| `route:knowledge N8` | behaviour | with a reason | knowledge.entities.keep-separate: settles a possible match; parses |
| `route:knowledge N9` | behaviour | with a reason | knowledge.entities.promote: candidates parse; promotes; again is 409 |

## route:mcp

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:mcp C1` | permission | with a reason and the app’s replacement test | mcp.settings, update-settings, tools: parse; 403 for a member; dark is 404 |
| `route:mcp C2` | permission | with a reason and the app’s replacement test | mcp.connections, revoke-all: parse; 403 for a member; dark is 404 |
| `route:mcp C3` | permission | with a reason and the app’s replacement test | mcp.revoke-connection: 204; unknown is 404; 403 for a member; dark is 404 |
| `route:mcp C4` | authentication | never | mcp-connections: the reader’s own parse; revoked, 204; unknown 404; key 403; dark 404 |

## route:me

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:me Y1` | behaviour | with a reason | me.get: the person parses |
| `route:me Y2` | behaviour | with a reason | me.update: the person renamed |
| `route:me Y3` | behaviour | with a reason | me.preferences: read and changed, each parses |

## route:members

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:members M1` | behaviour | with a reason | members.list: a page of the organisation’s members parses |
| `route:members M2` | permission | with a reason and the app’s replacement test | members.update-role: the member and the role; a member is 403; unknown is 404 |
| `route:members M3` | permission | with a reason and the app’s replacement test | members.set-groups: the member’s groups; a member is 403; not a member is 400 |
| `route:members M4` | permission | with a reason and the app’s replacement test | members.remove: 204; a member is 403; unknown is 404 |

## route:notifications

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:notifications N1` | behaviour | with a reason | notifications.list: a page parses, unread only when asked |
| `route:notifications N2` | behaviour | with a reason | notifications.unread-count: the count parses |
| `route:notifications N3` | behaviour | with a reason | notifications.read: every one marked read |

## route:search

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:search S1` | behaviour | with a reason | search.everything: the owner’s and a member’s answers parse; no words is a 400 |

## route:tenant

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:tenant O1` | behaviour | with a reason | tenant.get: the organisation parses |
| `route:tenant O2` | permission | with a reason and the app’s replacement test | tenant.update: the organisation renamed; a member is 403 |
| `route:tenant O3` | behaviour | with a reason | tenant.settings: the settings parse |
| `route:tenant O4` | permission | with a reason and the app’s replacement test | tenant.update-settings: the settings; a member is 403 |
| `route:tenant O5` | authentication | never | tenant.create: 201 with the new organisation (single mode: 404) |
| `route:tenant O6` | permission | with a reason and the app’s replacement test | tenant.delete: the owner deletes it, 204; a member is 403 (single mode: 404) |

## route:traces

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:traces T1` | permission | with a reason and the app’s replacement test | traces.list: a page of traces parses; a member is refused, 403 |
| `route:traces T2` | permission | with a reason and the app’s replacement test | traces.get: a trace parses; an unknown one is 404; a member is refused, 403 |

## route:uploads

| Key | Guards | Waivable | The test |
|---|---|---|---|
| `route:uploads L1` | behaviour | with a reason | uploads.create: 201 with the URL to PUT to |
| `route:uploads L1b` | behaviour | with a reason | uploads.create: an unknown target is 400; a size over the limit is 413 |
| `route:uploads L2` | behaviour | with a reason | uploads.confirm: the stored upload is confirmed; an unknown one is 404 |
| `route:uploads L3` | behaviour | with a reason | uploads.confirm: nothing stored yet is 400 upload_missing |
| `route:uploads L4` | authentication | never | uploads.content: the Worker’s own URL stores the bytes; a wrong token is 403 |
