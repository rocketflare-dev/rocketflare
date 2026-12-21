/**
 * `summarize-text`'s answer: the summary as Markdown, its key points, and a link to
 * the indexed document when the run was asked to store it. Parsed with the SAME
 * `summarizeTextOutputSchema` the runtime validated the output against.
 */

import { DocumentMagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { documentPath } from '@rocketflare/kit-contracts/ai/embeddings'
import type { SummarizeTextOutput } from '@rocketflare/kit-examples/example-agents/shared'
import { Markdown } from '@rocketflare/kit-sdk/ui-kit'
import type { AgentOutputProps } from '@rocketflare/kit-sdk/ui-wiring'
import { Link } from 'react-router'

export default function SummarizeTextOutputView({ output }: AgentOutputProps<SummarizeTextOutput>) {
  return (
    <div className="space-y-4">
      <Markdown content={output.summary} spacing="reading" className="text-sm max-w-[72ch]" />
      {output.keyPoints.length > 0 && (
        <div>
          <h3 className="text-sm font-medium mb-1">Key points</h3>
          <ul className="list-disc pl-5 text-sm space-y-0.5 max-w-[72ch]">
            {output.keyPoints.map(point => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      )}
      {output.documentId && (
        <Link
          to={documentPath(output.documentId)}
          className="link link-primary text-sm inline-flex items-center gap-1.5"
        >
          <DocumentMagnifyingGlassIcon className="w-4 h-4" />
          Open the indexed document
        </Link>
      )}
    </div>
  )
}
