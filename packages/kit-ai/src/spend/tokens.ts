/**
 * The character-based token estimate every limit in kit-ai is based on: chunk sizes, history
 * budgets, and the ledger's input tokens when a provider reports none. The spend context's, so the
 * usage ledger and every later context read the same number.
 */

/** ~4 characters per token for English prose — the estimate every limit here is based on. */
export const CHARS_PER_TOKEN = 4

/** A character estimate of the tokens in `text`, never a tokenizer count. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}
