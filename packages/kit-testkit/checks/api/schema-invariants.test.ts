/**
 * Schema invariants over the app's database (`../../src/conformance/schema-invariants.ts`), a kit
 * check: the sign-in uniques and the tenant cascade fail everywhere; `timestamptz` and uuid ids
 * fail on the kit's tables and warn on the app's own in an app.
 */
import { describeSchemaInvariants } from '../../src/conformance/schema-invariants'

describeSchemaInvariants()
