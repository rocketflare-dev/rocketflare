/** Hand-written types for `json-merge.mjs` (the workspace has no `allowJs`). */

export interface JsonKeyConflict {
  path: string[]
  base: unknown
  ours: unknown
  theirs: unknown
}

export function mergeJsonByKey(input: { base: string; ours: string; theirs: string }):
  | { state: 'merged'; text: string; conflicts: JsonKeyConflict[] }
  | { state: 'unparsable'; why: string }

export function jsonConflictText(
  rel: string,
  conflicts: JsonKeyConflict[],
  labels?: [string, string]
): string

export function keyPath(path: string[]): string

export interface JsonNode {
  type: 'object' | 'array' | 'string' | 'literal'
  start: number
  end: number
  value: unknown
  members?: { key: string; keyStart: number; value: JsonNode }[]
}

export function parseJson(text: string): JsonNode
