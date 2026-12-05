/**
 * Image content blocks (`ImageBlock`, `../types.ts`): what every chat client checks before a call
 * that carries one, and what a trace records of one.
 *
 * - **Checked before any request** (`guardImages`, applied by `createChatClient` to every adapter):
 *   only in a `user` message; a media type from `IMAGE_MEDIA_TYPES` whose bytes start with that
 *   type's signature; at most `maxBytes` decoded (`AI_IMAGE_MAX_BYTES`, `DEFAULT_IMAGE_MAX_BYTES`),
 *   `maxTotalBytes` decoded across the call (`AI_IMAGE_MAX_TOTAL_BYTES`,
 *   `DEFAULT_IMAGE_MAX_TOTAL_BYTES`) and `MAX_IMAGES_PER_CALL` images; a URL `https://`, without
 *   credentials, naming no loopback, private, link-local or internal host (IPv4, IPv6 and the
 *   IPv6 forms that carry an IPv4 address, a trailing dot ignored); a model that reads images (`ModelTraits.images`). A refusal is an
 *   `AiImageRefusedError` — an `AiError` `invalid_request` with a `reason` — thrown before the
 *   provider sees anything.
 * - **A URL is passed to the provider, never fetched here.** The provider fetches it from its own
 *   network, so it cannot reach this deployment's; the host check only refuses an address that
 *   could never be a public image. A name is never resolved here: one whose DNS answers a private
 *   address passes. That matters only for a self-hosted OpenAI-compatible server, which fetches
 *   from inside its own network: such a deployment sends bytes, not URLs. Workers AI takes no URL (its schemas take `data:` URIs), so a
 *   URL block on Workers AI is refused.
 * - **A trace never holds an image** (`redactImages`): its type and decoded size, or `url` as the
 *   source, and nothing else — no bytes, no URL.
 */
import type { AiProvider } from '@rocketflare/kit-contracts/ai/config'
import { modelTraits } from '@rocketflare/kit-contracts/ai/internal/models'
import type { ChatClient, ChatMessage, ChatParams, ImageBlock, ImageMediaType } from '../types'
import { AiError } from './errors'

/** The image types a call may carry: the ones every provider the kit speaks accepts. */
export const IMAGE_MEDIA_TYPES: readonly ImageMediaType[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]

/** Decoded bytes one image may hold when `AI_IMAGE_MAX_BYTES` is unset: Anthropic's own limit. */
export const DEFAULT_IMAGE_MAX_BYTES = 5_000_000

/**
 * Decoded bytes all of one call's images may hold together when `AI_IMAGE_MAX_TOTAL_BYTES` is
 * unset: so twenty images at the per-image cap are not sent, and checkpointed, as one call.
 */
export const DEFAULT_IMAGE_MAX_TOTAL_BYTES = 20_000_000

/** Images one call may carry. */
export const MAX_IMAGES_PER_CALL = 20

/** Longest URL accepted. */
const MAX_URL_LENGTH = 2048

/** What a client enforces; `maxBytes` per image, `maxTotalBytes` across the call, decoded. */
export interface ImageLimits {
  maxBytes: number
  /** Default `DEFAULT_IMAGE_MAX_TOTAL_BYTES`. */
  maxTotalBytes?: number
}

/** Why an image was refused — `AiImageRefusedError.reason`. */
export type ImageRefusal = 'role' | 'media_type' | 'data' | 'size' | 'count' | 'url' | 'model'

/** An image the call may not carry. An `AiError` `invalid_request`: the request, not the provider. */
export class AiImageRefusedError extends AiError {
  constructor(
    provider: AiProvider,
    readonly reason: ImageRefusal,
    message: string
  ) {
    super('invalid_request', provider, message)
    this.name = 'AiImageRefusedError'
  }
}

const isImage = (block: { type: string }): block is ImageBlock => block.type === 'image'

/** Every image block in a transcript, with the role of the message holding it. */
function imagesOf(
  messages: readonly ChatMessage[]
): { role: ChatMessage['role']; image: ImageBlock }[] {
  const out: { role: ChatMessage['role']; image: ImageBlock }[] = []
  for (const message of messages) {
    if (typeof message.content === 'string') continue
    for (const block of message.content) {
      if (isImage(block)) out.push({ role: message.role, image: block })
    }
  }
  return out
}

/** Whether a call carries any image. */
export const hasImages = (params: Pick<ChatParams, 'messages'>): boolean =>
  imagesOf(params.messages).length > 0

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** Decoded length of a base64 string, or null when it is not base64. */
export function base64Bytes(data: string): number | null {
  if (data.length % 4 !== 0 || !BASE64.test(data)) return null
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  return (data.length / 4) * 3 - padding
}

/** The first bytes of a base64 string. */
function headBytes(data: string, count: number): Uint8Array {
  const chars = Math.ceil(count / 3) * 4
  const binary = atob(data.slice(0, chars))
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** The image type the bytes' signature names, or null for none of the four. */
export function sniffImageType(data: string): ImageMediaType | null {
  const b = headBytes(data, 12)
  const at = (i: number, ...bytes: number[]) => bytes.every((v, k) => b[i + k] === v)
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  return null
}

/** Whether a dotted IPv4 address is one no public image can live on. */
function internalV4(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

/**
 * A host no public image can live on: loopback, private, link-local, site-local, a bare or
 * internal name (a trailing dot ignored: `localhost.` is `localhost`), and the IPv6 forms that
 * carry an IPv4 address — IPv4-compatible (`[::127.0.0.1]`, which the URL parser writes
 * `[::7f00:1]`), IPv4-mapped (`::ffff:`), NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), 6to4 (`2002::/16`)
 * and Teredo (`2001::/32`) — which a provider's network may route to an inside address. Names are
 * not resolved.
 */
function internalHost(hostname: string): boolean {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (host.endsWith('.internal') || (!host.includes('.') && !host.includes(':'))) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4) {
    return internalV4(Number(v4[1]), Number(v4[2]))
  }
  if (host.includes(':')) {
    return (
      host === '::' ||
      host === '::1' ||
      /^f[cd]/.test(host) ||
      /^fe[89a-f]/.test(host) ||
      host.startsWith('::ffff:') ||
      // IPv4-compatible (deprecated): `::` then at most the last 32 bits.
      /^::[0-9a-f]{1,4}(:[0-9a-f]{1,4})?$/.test(host) ||
      host.startsWith('64:ff9b:') ||
      host.startsWith('2002:') ||
      host.startsWith('2001:0:') ||
      host === '2001::' ||
      host.startsWith('2001::')
    )
  }
  return false
}

/** Why `url` may not be handed to a provider, or null. */
export function imageUrlIssue(url: string): string | null {
  if (url.length > MAX_URL_LENGTH) return `an image URL is longer than ${MAX_URL_LENGTH} characters`
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'an image URL does not parse'
  }
  if (parsed.protocol !== 'https:') return 'an image URL must be https://'
  if (parsed.username || parsed.password) return 'an image URL may not carry credentials'
  if (internalHost(parsed.hostname)) return 'an image URL names an internal address'
  return null
}

/** What is wrong with one image block, as `[reason, message]`, or null. Model-independent. */
export function imageBlockIssue(
  image: ImageBlock,
  limits: ImageLimits
): [ImageRefusal, string] | null {
  if ('url' in image) {
    const issue = imageUrlIssue(image.url)
    return issue ? ['url', issue] : null
  }
  if (!IMAGE_MEDIA_TYPES.includes(image.mediaType)) {
    return ['media_type', `an image's type must be one of ${IMAGE_MEDIA_TYPES.join(', ')}`]
  }
  const bytes = base64Bytes(image.data)
  if (bytes === null || bytes === 0) {
    return ['data', 'an image must be base64 bytes, without a data: prefix']
  }
  if (bytes > limits.maxBytes) {
    return ['size', `an image is ${bytes} bytes, over the ${limits.maxBytes}-byte limit`]
  }
  if (sniffImageType(image.data) !== image.mediaType) {
    return ['media_type', `an image's bytes are not ${image.mediaType}`]
  }
  return null
}

/**
 * Throw `AiImageRefusedError` for the first image this call may not carry to `provider`'s
 * `params.model`; nothing for a call with none.
 */
export function assertImagesAllowed(
  provider: AiProvider,
  params: Pick<ChatParams, 'messages' | 'model'>,
  limits: ImageLimits
): void {
  const images = imagesOf(params.messages)
  if (images.length === 0) return
  if (images.length > MAX_IMAGES_PER_CALL) {
    throw new AiImageRefusedError(
      provider,
      'count',
      `a call carries at most ${MAX_IMAGES_PER_CALL} images`
    )
  }
  const maxTotal = limits.maxTotalBytes ?? DEFAULT_IMAGE_MAX_TOTAL_BYTES
  const total = images.reduce(
    (sum, { image }) => sum + ('url' in image ? 0 : (base64Bytes(image.data) ?? 0)),
    0
  )
  if (total > maxTotal) {
    throw new AiImageRefusedError(
      provider,
      'size',
      `a call's images are ${total} bytes together, over the ${maxTotal}-byte limit`
    )
  }
  for (const { role, image } of images) {
    if (role !== 'user') {
      throw new AiImageRefusedError(provider, 'role', "an image belongs in a person's turn only")
    }
    const issue = imageBlockIssue(image, limits)
    if (issue) throw new AiImageRefusedError(provider, issue[0], issue[1])
    if (provider === 'workers_ai' && 'url' in image) {
      throw new AiImageRefusedError(
        provider,
        'url',
        'Workers AI takes an image as bytes, not a URL'
      )
    }
  }
  if (!modelTraits(provider, params.model).images) {
    throw new AiImageRefusedError(provider, 'model', `${params.model} does not read images`)
  }
}

/** `data:<type>;base64,<data>` for a bytes block, the URL for a URL block. */
export const imageUrlOf = (image: ImageBlock): string =>
  'url' in image ? image.url : `data:${image.mediaType};base64,${image.data}`

/** What a trace records of an image: its type and size (or that it was a URL), never its content. */
export type RedactedImage =
  | { type: 'image'; mediaType: ImageMediaType; bytes: number }
  | { type: 'image'; source: 'url' }

/** The transcript as a trace may hold it: every image replaced by its type and size. */
export function redactImages(messages: readonly ChatMessage[]): unknown[] {
  return messages.map(message =>
    typeof message.content === 'string' || !message.content.some(isImage)
      ? message
      : {
          role: message.role,
          content: message.content.map((block): unknown =>
            !isImage(block)
              ? block
              : 'url' in block
                ? ({ type: 'image', source: 'url' } satisfies RedactedImage)
                : ({
                    type: 'image',
                    mediaType: block.mediaType,
                    bytes: base64Bytes(block.data) ?? 0,
                  } satisfies RedactedImage)
          ),
        }
  )
}

/** `client` with every call's images checked first (`assertImagesAllowed`). */
export function guardImages(client: ChatClient, limits: ImageLimits): ChatClient {
  const check = (params: ChatParams) => assertImagesAllowed(client.provider, params, limits)
  return {
    provider: client.provider,
    ...(client.countTokens && { countTokens: client.countTokens.bind(client) }),
    complete: async params => {
      check(params)
      return client.complete(params)
    },
    async *stream(params) {
      check(params)
      yield* client.stream(params)
    },
  }
}
