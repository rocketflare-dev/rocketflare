/**
 * What an organisation keeps of a departure (`./tenant-departures.ts`) once the person's account is
 * deleted (`identity/internal/former-external.ts`): that whoever had this address left, and when. The
 * address is not here. `address_hash` is an HMAC of it under a key of the organisation's own, which
 * `tenant_departure_keys` holds sealed with `OAUTH_ENCRYPTION_KEY`: a copy of the database does not
 * say whose a row is, even to somebody with a list of addresses to try, and one person's rows in two
 * organisations have nothing in common.
 *
 * The key is a random one, and not `OAUTH_ENCRYPTION_KEY` itself, so that replacing that one re-seals
 * a single value here: a hash cannot be made again without the address. Private readers and writers:
 * `identity/erased-departures.ts`.
 */
import { pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'
import { tenantRef, timestamps } from '../../db/internal/columns'
import { tenantIsolation } from '../../db/internal/rls'
import { tenants } from './tenants'

export const tenantErasedDepartures = pgTable(
  'tenant_erased_departures',
  {
    tenantId: tenantRef(tenants),
    addressHash: text('address_hash').notNull(),
    /** When the latest membership ended. An invitation sent since asks the person back. */
    departedAt: timestamp('departed_at', { withTimezone: true }).notNull(),
  },
  table => [
    primaryKey({ columns: [table.tenantId, table.addressHash] }),
    tenantIsolation('tenant_erased_departures'),
  ]
)

/** One per organisation, made with its first erased departure. */
export const tenantDepartureKeys = pgTable(
  'tenant_departure_keys',
  {
    tenantId: tenantRef(tenants).primaryKey(),
    keyEnc: text('key_enc').notNull(),
    ...timestamps(),
  },
  () => [tenantIsolation('tenant_departure_keys')]
)
