/** Hand-written types for `plugins-job.mjs` (no `allowJs`). */
import type { JobVerdict } from './job-paths.mjs'
export { changedFiles } from './job-paths.mjs'
export function pluginsJobVerdict(changed: string[] | null): JobVerdict
