/**
 * Home's documents section: each document with where it is, the drop zone when there are none,
 * and nothing for a reader who may not read documents. Removed with the knowledge feature.
 */

import { withKitDefaultRoles } from '@rocketflare/kit-testkit/fixtures/roles'
import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import HomeDocuments, { documentState } from '@/ui/pages/documents/HomeDocuments'
import { DOC, DOC_ID, renderSection, summary } from './helpers/home-summary'

// The kit's default cells: what this file expects is the kit's matrix, whatever the app's is.
withKitDefaultRoles()

describe('HomeDocuments', () => {
  it('lists documents with where each one is', async () => {
    const data = summary()
    const doc = DOC
    expect(documentState(doc)).toBe('12 passages')
    expect(documentState({ ...doc, factCount: 1 })).toBe('12 passages · 1 fact')
    expect(documentState({ ...doc, status: 'pending' })).toBe('Indexing…')
    expect(documentState({ ...doc, status: 'failed' })).toBe('Could not be indexed')

    renderSection(<HomeDocuments />, data)
    expect(await screen.findByRole('link', { name: /Fire safety audit/ })).toHaveAttribute(
      'href',
      `/documents/${DOC_ID}`
    )
  })

  it('is a drop zone when the organisation has no documents', async () => {
    renderSection(<HomeDocuments />, summary({ knowledge: { recent: [], total: 0, pending: 0 } }))
    expect(
      await screen.findByRole('button', { name: /Drop a document here, or choose one/ })
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Upload document')).toBeInTheDocument()
  })

  it('renders nothing when the reader may not read documents', async () => {
    const { container } = renderSection(<HomeDocuments />, summary({ knowledge: null }))
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})
