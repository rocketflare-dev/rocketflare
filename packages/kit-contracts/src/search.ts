/**
 * Search over everything a person may open (`GET /api/search`): one short list of names per kind of
 * thing, each from the unit that owns it (`searchLists` on a unit). Documents by meaning, with their
 * passages and filters, are `POST /api/ai/documents/search`; pages and commands never leave the
 * browser.
 */
import { z } from 'zod'
import { isSameOriginPath } from './paths'

/** The kinds the kit's own units answer. A unit adds its own, `<unit id>.<name>`. */
export const SEARCH_KIND = {
  record: 'record',
  fact: 'fact',
  document: 'document',
  person: 'person',
  agent: 'agent',
  chat: 'chat',
} as const

export const SEARCH_MAX_QUERY = 200
export const SEARCH_GROUP_MAX = 20

/** One thing found. A list answers these best first, only what its reader may open. */
export const searchFindSchema = z.object({
  /** Unique within its kind. */
  id: z.string(),
  title: z.string(),
  /** A second line: a role, an address, the passage that matched. Plain text. */
  detail: z.string().nullable(),
  /** What sort of thing, where the kind alone does not say ("Property", "PDF"). */
  label: z.string().optional(),
  /** The day that matters to it: when a document was written, when a chat was last used. */
  date: z.coerce.date().optional(),
  /** Where it opens, on this app. */
  href: z.string().refine(isSameOriginPath, 'a path on this app'),
})
export type SearchFind = z.infer<typeof searchFindSchema>

export const searchGroupSchema = z.object({
  kind: z.string(),
  /** The heading over them ("People"). */
  label: z.string(),
  items: z.array(searchFindSchema),
})
export type SearchGroup = z.infer<typeof searchGroupSchema>

export const searchEverythingQuerySchema = z.object({
  q: z.string().trim().min(1).max(SEARCH_MAX_QUERY),
  /** Only these kinds, separated by commas; every kind when absent. */
  kinds: z
    .string()
    .optional()
    .transform(v => v?.split(',').filter(Boolean)),
  /** At most this many of each kind. */
  limit: z.coerce.number().int().min(1).max(SEARCH_GROUP_MAX).default(5),
})
export type SearchEverythingQuery = z.infer<typeof searchEverythingQuerySchema>

export const searchEverythingResponseSchema = z.object({
  query: z.string(),
  /** In the order to show them; a kind with nothing to show is left out. */
  groups: z.array(searchGroupSchema),
  /** The headings of lists that failed or took too long: the rest is still an answer. */
  unanswered: z.array(z.string()),
})
export type SearchEverythingResponse = z.infer<typeof searchEverythingResponseSchema>
