/**
 * The server half of an entity type for knowledge facts: what a unit — an app domain or a
 * plugin — registers in its `knowledgeEntityTypes` so extraction can attach facts to its rows.
 * Every type is `<unit id>.<name>`; there is no list of bare app types. A domain `sales` over its
 * own `customers` table (import the table FILE, never `db/schema/index.ts`):
 *
 *     export const sales = defineDomain({
 *       id: 'sales',
 *       knowledgeEntityTypes: [
 *         {
 *           type: 'sales.customer',
 *           label: 'Customer',
 *           table: customers,
 *           labelColumn: customers.name,           // what the default resolver matches
 *           aliasColumns: [customers.tradingName], // text or text[] columns, optional
 *           facts: z.object({
 *             contact_name: z.string().describe('The main contact at the customer'),
 *             renewal_date: z.iso.date().describe('When the contract renews'),
 *             // A closed set is an enum: its wordings are decided here, not compared as text.
 *             billing: z.enum(['monthly', 'quarterly', 'annual']).describe('How it is invoiced'),
 *           }),
 *           // A key whose value NAMES another entity: resolved like any mention, compared by it.
 *           refs: { contact_name: 'sales.person' },
 *         },
 *         // A type with NO table lives only as staging entities until somebody promotes one.
 *         { type: 'sales.person', label: 'Person', facts: z.object({ job_title: z.string() }) },
 *       ],
 *       …
 *     })
 *
 * **A leaf, types only.** `plugins/types.ts` imports this for the `ServerPlugin` field and
 * kit-sdk re-exports it, so it must reach no barrel: drizzle and shared TYPES, and the
 * `Database` / `AccessScope` types, nothing evaluated. The composer that reads the plugin barrel is
 * `./internal/registry.ts`; the default resolver is `./internal/resolve.ts`.
 */
import type {
  EntityCandidate,
  EntityFactsSchema,
  EntityTypeDeclaration,
} from '@rocketflare/kit-contracts/ai/knowledge-facts'
import type { Database } from '@rocketflare/kit-core/db/client'
import type { AccessScope } from '@rocketflare/kit-core/permissions/internal/access-sql'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'

/** What a resolver is given besides the mention: a database and WHOSE tenant (and reader) it is. */
export interface EntityResolveScope {
  db: Database
  /** The tenant is `access.tenantId` — a resolver never takes one from anywhere else. */
  access: AccessScope
  /** At most this many candidates, best first. */
  limit: number
}

/**
 * Maps a mention ("Brightside", "order 1042") to candidate rows of the type, best first, every
 * one in `scope.access.tenantId`. Scores are in [0, 1]; extraction links only above its threshold.
 */
export type EntityResolver = (
  name: string,
  scope: EntityResolveScope
) => Promise<readonly EntityCandidate[]>

/**
 * One registered entity type.
 *
 * - `type` / `label` / `facts` — the shared declaration (`EntityTypeDeclaration`): the type is
 *   `<unit id>.<name>`, the id of the domain or plugin registering it, then a snake_case name.
 * - `table` — the domain table its rows live in. **Optional**: a type with no table exists only as
 *   staging entities (`knowledge_entities`) until a person promotes one somewhere.
 * - `idColumn` (default the table's `id`), `labelColumn` (what a row is called — required for
 *   the default resolver), `aliasColumns` (`text` or `text[]` columns that also name it) — column
 *   OBJECTS of `table`, never strings, so the default resolver renders quoted identifiers drizzle
 *   built and never text from a registration. The table must have a `tenantId` column.
 * - `resolve` — replaces the default (trigram similarity over label + aliases, tenant-filtered)
 *   when a type needs its own matching ("order 1042" → the order NUMBER column).
 * - `mentions` — the reverse question, for `search_knowledge`'s facts block: which rows does a
 *   free-text QUERY name? Given the whole query, it answers rows whose name appears in it. The
 *   default (a table with a `labelColumn`) is `word_similarity` of the label and aliases against
 *   the query, over rows that carry facts. A type with a custom `resolve` and no `labelColumn` has
 *   none unless it brings one; its rows are then reached only through `lookup_facts`.
 */
export interface EntityTypeRegistration<F extends EntityFactsSchema = EntityFactsSchema>
  extends EntityTypeDeclaration<F> {
  table?: PgTable
  idColumn?: AnyPgColumn
  labelColumn?: AnyPgColumn
  aliasColumns?: readonly AnyPgColumn[]
  resolve?: EntityResolver
  mentions?: EntityResolver
}
