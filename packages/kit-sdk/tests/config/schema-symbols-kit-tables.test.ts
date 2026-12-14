/**
 * `@rocketflare/kit-sdk/schema-symbols` names the kit tables a unit's own table may hold a foreign
 * key to at MODULE scope: `files` (a stored document) and `agentRuns` (the run that read it), beside
 * `tenants` and `users`. A unit's `.references()` to them must point at the very table objects the
 * app's schema holds, so drizzle-kit generates the same constraint it would for a kit table.
 */

import * as appSchema from '@kit-app/db/schema'
import { agentRuns, files, tenantRef, tenants } from '@rocketflare/kit-sdk/schema-symbols'
import { getTableConfig, pgTable, uuid } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

/** A domain's table, as a domain writes it: both FKs `ON DELETE SET NULL`. */
const invoiceReads = pgTable('invoices_reads', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantRef(tenants),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
  runId: uuid('run_id').references(() => agentRuns.id, { onDelete: 'set null' }),
})

/** Each FK of a table as drizzle-kit reads it: the name, the columns either side, the action. */
function foreignKeys(table: Parameters<typeof getTableConfig>[0]) {
  return getTableConfig(table).foreignKeys.map(fk => {
    const ref = fk.reference()
    return {
      name: fk.getName(),
      columns: ref.columns.map(c => c.name),
      foreignTable: getTableConfig(ref.foreignTable).name,
      foreignColumns: ref.foreignColumns.map(c => c.name),
      onDelete: fk.onDelete,
      target: ref.foreignTable,
    }
  })
}

describe('schema-symbols: the kit tables a unit table may reference', () => {
  it('are the app schema’s own table objects', () => {
    expect(files).toBe(appSchema.files)
    expect(agentRuns).toBe(appSchema.agentRuns)
  })

  it('generate the FK a kit table would: files.id and agent_runs.id, on delete set null', () => {
    const fks = foreignKeys(invoiceReads).filter(fk => fk.foreignTable !== 'tenants')
    expect(fks.map(({ target: _, ...fk }) => fk)).toEqual([
      {
        name: 'invoices_reads_file_id_files_id_fk',
        columns: ['file_id'],
        foreignTable: 'files',
        foreignColumns: ['id'],
        onDelete: 'set null',
      },
      {
        name: 'invoices_reads_run_id_agent_runs_id_fk',
        columns: ['run_id'],
        foreignTable: 'agent_runs',
        foreignColumns: ['id'],
        onDelete: 'set null',
      },
    ])
    expect(fks[0]?.target).toBe(appSchema.files)
    expect(fks[1]?.target).toBe(appSchema.agentRuns)
  })
})
