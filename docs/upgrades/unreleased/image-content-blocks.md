---
breaking: false
migrations: []
areas: [api, config, docs]
touches_surfaces: []
requires_surfaces: []
manual: false
exports:
  - row: kit-ai/./models/types#ContentBlock
    change: compatible
  - row: kit-ai/./config#aiConfig
    change: compatible
  - row: kit-sdk/./ai#StructuredCallOptions
    change: compatible
---

## What changed

A model call can carry images: an `image` content block (base64 bytes or an `https://` URL) in a person's turn, mapped by every adapter, checked before any request, and never written to a trace.

- `ContentBlock` (`@rocketflare/kit-ai/models/types`) gains `ImageBlock`: `{ type: 'image', mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif', data }` (base64, no `data:` prefix) or `{ type: 'image', url }`. `runToolLoop` and `callStructuredTool` take it in a `user` message; `ctx.ai.structured` takes `images?: ImageBlock[]`, read after `input`. `ImageBlock` and `ImageMediaType` are exported from `@rocketflare/kit-sdk/ai`.
- Each adapter sends it as its API spells it: Anthropic an `image` block (base64 or URL source), Chat Completions an `image_url` part, the Responses API an `input_image`, Workers AI an `image_url` with a `data:` URI on the models whose schema takes one (Gemma 4 26B, Qwen 3.8 27B, DeepSeek V4.1 Flash, Inkling 2 Small, Llama 4 Scout, Mistral Small 3.1, Llama 3.2 11B Vision). A turn without an image is sent exactly as before.
- Every chat client refuses a bad image before the provider sees anything, with `AiImageRefusedError` (an `AiError` `invalid_request` with a `reason`): a type off the list or bytes that are not that type, over `AI_IMAGE_MAX_BYTES` decoded (new optional var, default 5 000 000), over `AI_IMAGE_MAX_TOTAL_BYTES` decoded across the call's images (new optional var, default 20 000 000) or 20 per call, an image in an assistant turn, a URL that is not https, carries credentials or names an internal address (loopback, private, link-local, site-local, `.internal`/`.local`/bare names, a trailing dot ignored, and the IPv6 forms that carry an IPv4 address: IPv4-compatible, IPv4-mapped, NAT64, 6to4, Teredo), a URL on Workers AI, or a model that reads no image (`ModelTraits.images`: GPT-3.5, the original GPT-4, o1-mini, o3-mini, any Workers AI model off the list). `ctx.ai.structured` answers the same refusal as 400 `validation_failed`, `details[0].code` the reason, before any request or `ai_usage` row.
- A URL is handed to the provider, never fetched by the kit, so it cannot reach the deployment's own network. A name is never resolved: one whose DNS answers a private address passes the check. That matters only for a self-hosted OpenAI-compatible server, which fetches from its own network; such a deployment should send bytes, not URLs.
- A trace (the OTLP export, `ai_spans`, an app's span sink) records each image as its type and decoded size, or `source: 'url'`, never the bytes or the URL; `privacy: 'strict'` records nothing, as before. `ctx.ai.structured`'s span carries `rocketflare.images` (the count) when not strict.

## How to apply

- Take `packages/kit-contracts`, `packages/kit-ai` and `packages/kit-sdk` (the sealed packages carry the change).
- Optionally set `AI_IMAGE_MAX_BYTES` in both tomls' `[vars]` to lower the per-image limit (unset is 5 000 000), and `AI_IMAGE_MAX_TOTAL_BYTES` the limit across one call's images (unset is 20 000 000).
- To send a stored file, read it under the caller's own access (`openFile`) and pass its bytes, base64, as an `ImageBlock`.

## Conflicts to expect

- Code that switches exhaustively over `ContentBlock` (an `assertNever` default) needs an `image` case; a model never answers with one, so the case may do nothing.

## Verify

- `pnpm test config packages/kit-ai/tests/config/image-blocks.test.ts packages/kit-contracts/tests/config/model-traits.test.ts` passes.
- `pnpm test api packages/kit-sdk/tests/api/unit-ai-structured.test.ts` passes.
