/**
 * Development seed — idempotent, run as `pnpm seed` (loads .dev.vars). Multi-tenant:
 * tenant `Acme` (`acme`) with owner/admin/member `*@example.test` (verified), a pending invitation
 * for `invited@example.test`, one API key printed ONCE on a line labelled `api key:` (only its hash
 * is stored; both it and the invite link are labelled as local demo values) and a global
 * admin `admin@<devAccountDomain>` (`src/brand.ts`; `admin@rocketflare.local` in the kit) — the
 * accounts the login page's quick-login buttons show, `brandDevAccounts(BRAND)` (with the brand's
 * `devAccountsExtra`, one per role the app adds). `TENANCY_MODE=single`:
 * the single tenant is named after `APP_NAME` (else the brand's name) with slug `default` instead. Node-only script; the Worker never imports it.
 *
 * `pnpm seed --demo` (or `SEED_DEMO=1`) additionally fills the workspace with a realistic picture
 * of a logistics company in use — more members, two sibling tenants, two weeks of activity,
 * conversations, an indexed knowledge base, finished agent runs, an AI usage ledger and rebuilt
 * agent runs and AI usage — so every page has something to show; an installed plugin adds its
 * own through `seedDemo` (the analytics plugin seeds dashboards and rebuilds its fact table).
 * Every demo row carries a fixed id derived
 * from a namespace (`demoId`) and is inserted `onConflictDoNothing`, so re-running adds nothing
 * (timestamps are therefore frozen at the first demo run) — except what is DERIVED from the demo
 * document texts: a changed text replaces that document's content and chunks, and the two agent
 * runs' input/output and tool-result events are re-derived on every run. Chunk vectors come from
 * `deterministicEmbedding` (no embeddings provider exists under `tsx`): against a query embedded by
 * the real provider the dense half of the hybrid search is noise, so it is the lexical half
 * (`websearch_to_tsquery`) that finds a seeded passage from `/search` or `search_knowledge`.
 */

import { getScriptDatabase } from '@rocketflare/kit-core/db/client'
import { runSeed } from '@rocketflare/kit-tools/seed/seed'
import { brandDevAccounts } from '@rocketflare/kit-ui/components/identity/dev-accounts'
import { BRAND } from '../src/brand'
import { registeredSchema } from '../src/db/registered-schema'
import { kit } from '../src/kit'
import { serverUnits } from '../src/units/server'

// The app's entry: its database over its whole schema (plugins' and domains' tables included), its
// installed plugins and domains, whose tenant and seed hooks run, every unit it composes (whether
// the demo writes chat and knowledge rows follows them), its contracts (the flag
// registry `--feature` writes to), the example agents' schemas, and its brand's name and dev
// accounts (the domain the login page's quick-login buttons use too), handed to the seed library.
//
// `exampleAgents`: the demo's recorded runs of the kit's example agents, for an app that added the
// `example-agents` domain (`pnpm examples add example-agents`). Hand it the domain's schemas from
// `@rocketflare/shared/example-agents/index`: `summarizeText: { maxChars: SUMMARIZE_TEXT_MAX_CHARS,
// input: summarizeTextInputSchema, output: summarizeTextOutputSchema }` and `researchTopic: {
// input: researchTopicInputSchema, output: researchTopicOutputSchema }`. Empty: no recorded run.
void runSeed({
  openDatabase: url => getScriptDatabase(url, process.env, registeredSchema),
  units: serverUnits,
  composedUnits: kit.units,
  contracts: kit.contracts,
  exampleAgents: {},
  appName: BRAND.name,
  appSlug: BRAND.slug,
  devAccounts: brandDevAccounts(BRAND),
})
