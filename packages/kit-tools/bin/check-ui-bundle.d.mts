/**
 * What a set of loaded files weighs; `kitGzipBytes` is the JavaScript's, less an installed
 * plugin's share.
 */
export interface UiWeight {
  files: number
  bytes: number
  gzipBytes: number
  cssGzipBytes: number
  kitGzipBytes: number
}

export interface UiBundleMeasure {
  chunks: number
  budget: {
    startUp: { files?: number; jsGzipBytes?: number } | null
    views: Record<string, { modules: string[]; files?: number; jsGzipBytes?: number }>
  }
  startUp: UiWeight
  /** Modules in a start-up chunk that only a lazy import reaches. */
  lazyOnly: string[]
  /** An installed plugin's modules inside the entry chunk. */
  pluginsInEntry: string[]
  views: Record<string, UiWeight | { problem: string }>
  copies: Record<string, string[]>
}

/**
 * The problems with the bundle in `dist` (`index.html` + `assets/`); empty when it holds. Under
 * `budget: 'warn'` (an app) a ceiling crossed goes to `warnings` instead of the problems.
 */
export function checkUiBundle(
  dist: string,
  options?: { runPage?: boolean; budget?: 'fail' | 'warn'; warnings?: string[] }
): string[]
/** The measurements from `dist` and the build report beside it, or why there are none. */
export function measureUiBundle(dist: string): UiBundleMeasure | { problem: string }
/** One line per measure, for the success message. */
export function describeUiBundle(m: UiBundleMeasure): string[]
/** Each shared library's distinct install folders among the report's module ids. */
export function libraryCopies(
  report: { chunks: { modules: { id: string }[] }[] },
  libraries?: readonly string[]
): Record<string, string[]>
