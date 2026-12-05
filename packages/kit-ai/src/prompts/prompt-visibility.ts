/**
 * Who may READ a prompt — the one rule `GET /api/ai/prompts` and `GET /api/ai/prompts/:key` share
 * (docs/CONCEPTS.md §1, "Prompts follow their unit"). The same shape as a run's rule
 * (`packages/kit-agents/src/runs/internal/visibility.ts`):
 *
 * - a role that sees every row IN the prompt's unit (`seesAllRows(auth, domain)`: a tenant admin+,
 *   or a member whose group holds `admin` of the unit) sees it, whatever its visibility, even
 *   while the unit is off;
 * - anyone else sees it only while they may OPEN the unit (`auth.domains`: its access mode and the
 *   kill switch decide), and, for a prompt stamped `visibility: 'groups'`, only while one of their
 *   groups holds a grant in the unit (`auth.grantedDomains`).
 *
 * A core prompt is always `tenant` and open to every member, so with no domain grants and no
 * domain settings the answer is exactly the old one: every member reads every prompt. A hidden
 * prompt is answered like an unknown key (404 `prompt_not_found`), never 403, so its existence does
 * not leak. Writing stays `manage Prompt` (tenant admin+): only who may read changed.
 */
import { CORE_UNIT_ID, type RowVisibility } from '@rocketflare/kit-contracts/org/domain-grants'
import { seesAllRows } from '@rocketflare/kit-core/http/middleware/internal/permissions'
import type { AuthContext } from '@rocketflare/kit-core/http/types'

export type PromptViewer = Pick<
  AuthContext,
  'isGlobalAdmin' | 'tenantUser' | 'domainRoles' | 'domains' | 'grantedDomains' | 'ability'
>

export function canSeePrompt(
  auth: PromptViewer,
  prompt: { domain: string; visibility: RowVisibility }
): boolean {
  if (seesAllRows(auth, prompt.domain)) return true
  if (prompt.domain === CORE_UNIT_ID) return prompt.visibility === 'tenant'
  if (!auth.domains.includes(prompt.domain)) return false
  return prompt.visibility === 'tenant' || auth.grantedDomains.includes(prompt.domain)
}
