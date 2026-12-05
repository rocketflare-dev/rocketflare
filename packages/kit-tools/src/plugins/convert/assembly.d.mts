/**
 * Hand-written types for `assembly.mjs` (no `allowJs`). Keep in step with its exports.
 */
import type { LeftItem } from './plan.mjs'

export const ASSEMBLY_SLOTS: Readonly<{ server: string[]; ui: string[] }>
export function engineUnitName(kind: 'server' | 'ui', id: string): string
export function assemblyPath(kind: 'server' | 'ui', id: string): string

export interface AssemblyHalf {
  kind: 'server' | 'ui'
  file: string
  engine: string
  unit: string
  mount: string
  mountRemoved: boolean
  mountInlined: boolean
}

export function planAssembly(ctx: {
  id: string
  manifest: any
  placed: { from: string; to: string | null; role: string }[]
  texts: Map<string, string | Uint8Array>
  packageName: string
  subpaths: Set<string>
  probeFrom: (importerFrom: string, specifier: string) => string | null
}): {
  halves: AssemblyHalf[]
  assembly: { server?: string; ui?: string; cli?: string }
  texts: Map<string, string>
  added: { from: string; to: string; role: 'scaffold'; text: string }[]
  removed: string[]
  resolved: { file: string; specifier: string }[]
  left: LeftItem[]
}
