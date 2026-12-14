/**
 * `@rocketflare/kit-sdk/schema-symbols` also names `documents` (the knowledge base's document
 * row) as a table a unit's own table may hold a foreign key to at MODULE scope, beside `files` and
 * `agentRuns` (`schema-symbols-kit-tables.test.ts` beside this). A unit's
 * `.references()` must point at the very table object the app's schema holds, so drizzle-kit
 * generates the same constraint it would for a kit table.
 */

import * as appSchema from '@kit-app/db/schema'
import { documents, tenantRef, tenants } from '@rocketflare/kit-sdk/schema-symbols'
import { getTableConfig, pgTable, uuid } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

/** A domain's table, as a domain writes it: the ingested document, `ON DELETE SET NULL`. */
const meetingNotes = pgTable('meeting_notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: tenantRef(tenants),
  documentId: uuid('document_id').references(() => documents.id, { onDelete: 'set null' }),
})

describe('schema-symbols: documents as a table a unit table may reference', () => {
  it('is the app schema’s own table object', () => {
    expect(documents).toBe(appSchema.documents)
  })

  it('generates the FK a kit table would: documents.id, on delete set null', () => {
    const fks = getTableConfig(meetingNotes)
      .foreignKeys.map(fk => {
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
      .filter(fk => fk.foreignTable !== 'tenants')
    expect(fks.map(({ target: _, ...fk }) => fk)).toEqual([
      {
        name: 'meeting_notes_document_id_documents_id_fk',
        columns: ['document_id'],
        foreignTable: 'documents',
        foreignColumns: ['id'],
        onDelete: 'set null',
      },
    ])
    expect(fks[0]?.target).toBe(appSchema.documents)
  })
})
