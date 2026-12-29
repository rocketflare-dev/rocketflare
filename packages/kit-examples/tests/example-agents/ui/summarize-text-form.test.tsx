/**
 * The `summarize-text` example's hand-written run form (`ui/forms/summarize-text.tsx`), as the
 * domain registers it in `agentForms` and the kit's run modal drives it: it starts from the
 * registered empty draft, shows a field error from the shared `summarizeTextInputSchema`, and what
 * the schema makes of the draft — trimmed, defaults filled — is exactly the run's input. The modal
 * posting it is the kit's (`RunAgentModal`).
 */

import { EXAMPLE_SUMMARIZE_TEXT_AGENT } from '@rocketflare/kit-examples/example-agents/shared'
import { exampleAgentsUi } from '@rocketflare/kit-examples/example-agents/web/ui'
import { renderWithProviders } from '@rocketflare/kit-testkit/integration'
import { fireEvent, screen } from '@testing-library/react'
import { Suspense, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

type Issue = { path: readonly PropertyKey[]; message: string }

const form = exampleAgentsUi.agentForms?.[EXAMPLE_SUMMARIZE_TEXT_AGENT]

/** The modal's part: it owns the draft and, on submit, parses it with the form's schema. */
function Harness({ onInput }: { onInput: (input: unknown) => void }) {
  if (!form) throw new Error('example-agents registers no form for summarize-text')
  const [draft, setDraft] = useState<unknown>(form.initial)
  const [issues, setIssues] = useState<Issue[] | undefined>()
  return (
    <form
      onSubmit={e => {
        e.preventDefault()
        const parsed = form.schema.safeParse(draft)
        if (!parsed.success) return setIssues(parsed.error.issues)
        setIssues(undefined)
        onInput(parsed.data)
      }}
      noValidate
    >
      <Suspense fallback={null}>
        <form.Component value={draft} onChange={setDraft} issues={issues} />
      </Suspense>
      <button type="submit">Run</button>
    </form>
  )
}

describe('the summarize-text run form', () => {
  it('validates with the shared schema, and its input is the trimmed draft with defaults', async () => {
    const onInput = vi.fn()
    renderWithProviders(<Harness onInput={onInput} />)
    // The fields arrive from the form's lazy module, whose first import is slow on a busy machine.
    const text = await screen.findByLabelText('Text to summarise', undefined, { timeout: 15_000 })

    // Empty text → a field error, no input
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0)
    expect(onInput).not.toHaveBeenCalled()

    fireEvent.change(text, { target: { value: '  Some long text  ' } })
    fireEvent.change(screen.getByLabelText('Style'), { target: { value: 'paragraph' } })
    fireEvent.click(screen.getByLabelText('Index the result for search'))
    fireEvent.click(screen.getByRole('button', { name: 'Run' }))

    expect(onInput).toHaveBeenCalledWith({
      text: 'Some long text',
      style: 'paragraph',
      index: true,
    })
  })
})
