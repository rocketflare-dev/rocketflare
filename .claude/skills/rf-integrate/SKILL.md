---
name: rf-integrate
description: Connects this app to an outside vendor (a CRM, accounting, a calendar, chat, a ticketing system). Researches whether the vendor's MCP server does the job or its API or SDK is needed, settles whose account acts, how it signs in, its address and its webhooks, then builds it with `pnpm map`, tests it and tries it locally. Use when someone says "connect my app to X", "integrate with X", "use X's MCP server", "react when something changes in X", or "let the assistant act in X".
argument-hint: "[the vendor, and what the app needs from it]"
---

# Connect the app to a vendor

> **This app's additions.** If `docs/app/skills/rf-integrate.md` exists, read it first. It may add steps and narrow this skill, never relax its safety rules (what it says never to do, or to do only with a yes); where it tries to, this skill wins.

`$ARGUMENTS` is the vendor and what the app needs from it. Empty: ask which vendor, and what for, in one
question. First, `pnpm plugin list --available`: when a published plugin already connects this vendor,
hand over to `/rf-plugin add <id>` and stop. In a plugin's own repository, or for one the app writes, every step below
is the same with `--in <plugin>`.

What the kit holds (connections, sealed credentials, sign-in, the host-pinned client, health, audit, the
screens), the three ways to use an MCP server, and the gaps: `docs/CONCEPTS.md` §17. The rules every step
below follows: `.claude/rules/kit/integrations.md`. Read both before step 1.

## 1. Research first, never a yes/no

Recommend from evidence in the vendor's own documentation, read now, never from memory.

1. **What the app needs**, listed with the person: each read, each write, each event to react to, and for
   whom (the organisation, or each person with their own account).
2. **The vendor's MCP server, tool by tool against that list**: does each action exist, on the right
   account (the organisation's or the person's), with the fields the app needs; are its read-only hints
   honest (a tool marked read-only that changes something would run without asking); its rate limits; how it
   signs in; whether its address is fixed or each customer's own.
3. **The API and the SDK the same way**: each action, its scopes, its rate limits, and whether the SDK runs
   on Workers (no Node-only module; a fetch it can be handed). An SDK that does not run there is used for its
   types only.
4. **Write the comparison down** in `docs/features/<vendor>-integration.md` (a plugin's in
   its own `packages/plugin-<id>/docs/`): the list, one row per need with
   what MCP, the API and the SDK offer, and a recommendation:

   | Recommendation | When |
   |---|---|
   | An AI tool connection an admin adds (no code) | the model alone uses the server's tools, and each organisation picks and trusts them |
   | A declared MCP integration (`kind: 'mcp'`) | reviewed code relies on named tools, or the app ships the vendor for every organisation |
   | Direct calls from code (`ctx.integrations.mcp`, `ctx.integrations.client`) | a job, an event or a tool runs a fixed step, no model choosing |
   | A declared API integration | the MCP server lacks an action, a field or the right account, or code needs typed calls |
   | A mix | say which need goes which way |

   **Events always need the vendor's webhooks**: MCP has no push. A need no path meets is a gap: say so.

**Done when** the person has read the comparison and said which way.

## 2. Settle the choices

Ask with `AskUserQuestion`, one question at a time, only what step 1 left open:

- **Whose account acts**: the organisation's, each person's, or both (`ownership`). A job, an event or a cron
  uses the organisation's only.
- **One entry or two**: two when the organisation's connection is another kind of access, such as an administrator's consent
  to read everybody's directory, beside people signing in for their own mail. Each has its own page and switch. Another
  owner alone is one entry with `ownership: 'both'`.
- **Products**, when one sign-in covers several (calendar, mail, files): which there are, which start on, and which scopes each needs.
- **Sharing**, for `both`: agents use the organisation's account for people without their own only once an admin shares it.
  Say so, and what that account can read: once shared, everyone who may use the integration can ask for it.
- **Who may see the data**: the permission of the page that shows it, which each tool asks for too. No page yet: the new
  permission the scaffold writes, and which roles hold it.
- **How it signs in**: an API key, OAuth (a person's sign-in, an admin's consent for the whole vendor tenant,
  or the app's own credentials), and whether an organisation may bring its own vendor app instead of the
  operator's.
- **The address**: fixed hosts, or one an admin enters per organisation for a vendor each customer hosts
  (`baseUrl`).
- **Webhooks**, when step 1 found events: `endpoint` mode (an address per connection, subscribed by the kit
  or pasted into the vendor's console) or `app` mode (one address for the operator's vendor app, every
  organisation's deliveries signed with its secret).
- **Sends to the vendor**, when the app must tell it of its own events: each is an `outbound` webhook (an
  event, a title, a handler), to the declared hosts or to an address an admin enters; an admin turns each on.
- **Which writes may skip the person's yes**: none by default. Each exception is the person's, per tool.

Then say what they will get, and change a choice where it surprises them:

- **An admin** sees the vendor in Settings → Integrations: its logo, what it may do, Connect (for the organisation's account), and
  Always allow, Needs approval or Off for each tool.
- **A person** sees it under My connections when it takes their own account, with the same three choices for that account. With
  none connected, the assistant shows Connect the first time a tool is needed, in chat.

**Done when** each choice is answered, and added to the comparison file.

## 3. Build it through `pnpm map`

Run `/rf-build`'s steps with `pnpm map start "<the vendor connected, doing what step 1 listed>"`, the person's
request on stdin, word for word. When `pnpm map next` asks, record each step 2 answer with
`pnpm map decided`, and the person's own words with `pnpm map rule`; name the comparison file in the brief of
each ticket that builds the integration.

The ticket that declares it starts from the scaffold:

```bash
pnpm integration new <id> --auth apikey|oauth2 --in <domain|plugin> --title "<Vendor>" --host <api host>
pnpm integration new <id> --new-domain --auth oauth2 --login-host <sign-in host> --host <api host>
```

The second form gives the vendor a domain of its own (`--new-plugin`: a plugin of the app's own), and signs in on another host than the API. A declared MCP integration edits the result to `kind: 'mcp'`. Then fill in, from the
vendor's documentation:

- **The logo and the words**: the vendor's own mark for the placeholder, `permissions` as a person reads them before
  connecting (on each product, when it has them), and each tool's `mcp.title`.
- **`hosts`**: every host it calls, nothing more. **Auth**: the endpoints, scopes and flows step 2 chose.
- **`health`**: the cheapest read that proves the credential works.
- **Tools**: one per need, each offered on the permission step 2 settled. A write asks by default; leaving `approval` out of an MCP tool, or marking a write
  as not needing a yes, is a choice made per tool in step 2.
- **Webhooks and events**: the events step 1 listed, with `defineWebhooks` in the mode step 2 chose. An agent
  that reacts to one starts from its event.
- **Outbound**: `outbound: { <key>: on('<event>', '<title>', handler) }` for each send step 2 settled; the
  handler shapes the body and posts with `client.fetch`.

## 4. Tests

Copy the scaffold's two tests. The second asks for the write in chat and approves its card with `callToolInChat`
(`@testkit/integration`); a plugin's passes once `pnpm plugin add` has wired it. From `@testkit/integrations`: `fakeVendor` for every vendor
call (never the real vendor, never a real key), `connectAs` instead of a sign-in, `deliverWebhook` for a
signed delivery (and a badly signed one), `runQueuedJobs` to follow a delivery to its events,
`tenantIsolationCases` to show another organisation cannot read the connection, and `overMcpCases` for tools
reached through `/mcp`. Add a case that one member cannot use another member's connection.

```bash
pnpm test api <the test>
```

## 5. Try it locally

`pnpm dev`, then connect: Settings → Integrations, or for an API key
`pnpm cli integrations connect <id> --enable --key-file <file>`, and `pnpm cli integrations test <connectionId>`.
Ask the assistant in chat to use a tool, and approve a write on its card. A vendor sending webhooks must
reach this machine: `pnpm dev:tunnel` gives a public address (the person's yes first), and the integration's
card in Settings shows the address to give the vendor (`pnpm cli integrations endpoints` lists them).

## 6. Check the safety rules

Read each rule in `.claude/rules/kit/integrations.md` against the diff, run `pnpm plugin check <id>` for a plugin, and fix
what fails before `pnpm gate`: no proxy and no bare `fetch` (only the integration's client), an SDK through `client.sdk` that
runs on workerd and loads inside the handler, who acts decided by the context, approval on every write the
person did not exempt, and the vendor's answers reaching a model only as a tool's result (never in a prompt or a
description, and never from a tool that says `readsContent: false`). The operator's
secrets go through `/rf-provision`, which the person runs.

End with the report `pnpm map next` prints, and `AskUserQuestion`: connect another vendor, try this one
deployed, or stop.
