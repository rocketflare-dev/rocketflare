export const EGRESS_DECISION_ID: 'tool-egress'
export const EGRESS_DECISION_QUESTION: string
export const EGRESS_DECISION_FILE: string
// biome-ignore lint/suspicious/noExplicitAny: the TypeScript module, loaded at run time
export function loadTypescript(root: string): any
export interface ProposalEvidence {
  file: string
  line: number
  text: string
  why: string
}
export interface AppTool {
  unit: { kind: string; id: string }
  tool: string
  file: string
  line: number
  answered: boolean
  /** No handler: may leave `egress` out, never asked. */
  terminal?: boolean
  /** For an unanswered tool: `true`, `false`, or `null` (ask, no proposal). */
  proposal?: boolean | null
  evidence?: ProposalEvidence
}
// biome-ignore lint/suspicious/noExplicitAny: the TypeScript module
type Options = { skipDirs?: readonly string[]; ts?: any }
export function unitOfFile(
  relPath: string,
  domains?: ReadonlySet<string>
): { kind: string; id: string }
export function scanAppTools(root: string, options?: Options): AppTool[]
export function unansweredAppTools(root: string, options?: Options): AppTool[]
export function describeProposal(tool: AppTool): string[]
export interface PluginEgressGap {
  id: string
  repo: string | null
  tools: readonly AppTool[]
}
export function pluginEgressLines(
  plugins: readonly PluginEgressGap[],
  options?: { command?: string }
): string[]
export function egressDecisionLines(
  tools: readonly AppTool[],
  options?: { command?: string; pending?: number; plugins?: readonly PluginEgressGap[] }
): string[]
export function writeEgressAnswers(
  root: string,
  answers: readonly { file: string; tool: string; line?: number; answer: boolean }[],
  // biome-ignore lint/suspicious/noExplicitAny: the TypeScript module
  options?: { ts?: any }
): string[]
