/**
 * `tapUsage` wraps a `ChatClient` so every generation reports its usage through one callback — a
 * client wrapper, like tracing. The inference context's: it knows the client, and the ledger
 * (`../spend/usage.ts`, spend) is whatever the callback writes to.
 */
import type { TokenUsage } from '@rocketflare/kit-contracts/ai/chat'
import type { ChatClient, ChatResult } from './types'

export type UsageTap = (usage: TokenUsage, result: ChatResult) => void | Promise<void>

/** Wrap a client so every `complete`/`stream` result reports its usage. The tap must not throw. */
export function tapUsage(client: ChatClient, onUsage: UsageTap): ChatClient {
  const report = (result: ChatResult) => {
    void Promise.resolve(onUsage(result.usage, result)).catch(() => {})
  }
  return {
    provider: client.provider,
    countTokens: client.countTokens?.bind(client),
    async complete(params) {
      const result = await client.complete(params)
      report(result)
      return result
    },
    async *stream(params) {
      for await (const delta of client.stream(params)) {
        if (delta.type === 'end') report(delta.result)
        yield delta
      }
    },
  }
}
