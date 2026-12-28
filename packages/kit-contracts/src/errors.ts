import { z } from 'zod'

/**
 * The ONE error envelope every API response uses — from `app.onError`, `notFound`, the
 * zValidator hook, and `ApiError` thrown in routes. The UI's `api-client.ts` parses this
 * into `ApiError` so callers can branch on `code`.
 */
export const apiErrorSchema = z.object({
  /** Short human-readable summary, e.g. "Forbidden" */
  error: z.string(),
  statusCode: z.number().int(),
  /** Machine-readable discriminator, e.g. "pending_approval", "validation_failed" */
  code: z.string().optional(),
  /** Field-level or structured detail (zod issues, etc.) */
  details: z.unknown().optional(),
})

export type ApiErrorBody = z.infer<typeof apiErrorSchema>

/** Well-known `code` values shared by API and UI. Extend per app. */
export const ERROR_CODES = {
  validationFailed: 'validation_failed',
  unauthorized: 'unauthorized',
  sessionExpired: 'session_expired',
  forbidden: 'forbidden',
  notFound: 'not_found',
  conflict: 'conflict',
  rateLimited: 'rate_limited',
  pendingApproval: 'pending_approval',
  noTenant: 'no_tenant',
  tenantSuspended: 'tenant_suspended',
  blocked: 'blocked',
  /**
   * 403 (dev login) / `/login?error=` (every redirecting sign-in): a plugin's connection claims the
   * email's domain and requires single sign-on (`ServerPlugin.ssoPolicy`). `details.method`, when
   * known, is the `GET /auth/methods` `pluginMethods` id to send the person to.
   */
  ssoRequired: 'sso_required',
  tenancyModeSingle: 'tenancy_mode_single',
  /** 400: a native app's one-time sign-in code that is unknown, used, expired or not this app's. */
  invalidCode: 'invalid_code',
  /** 403: a session visiting an organisation as support, or acting for somebody else, is not handed on. */
  actingSession: 'acting_session',
  /** 403: the session is older than the deployment now lets one be, so it signs in again first. */
  signInAgain: 'sign_in_again',
  /** 409: the browser's account or organisation is no longer the one the page showed. */
  sessionChanged: 'session_changed',
  csrf: 'csrf_failed',
  /** 403: the API key is valid but its scopes do not allow this method. */
  insufficientScope: 'insufficient_scope',
  /** 503: no chat/embeddings provider resolves for the tenant. */
  aiNotConfigured: 'ai_not_configured',
  /** 503: the `AGENT_RUN_WORKFLOW` binding is missing, so a run cannot be started. */
  agentRunsNotConfigured: 'agent_runs_not_configured',
  /** 409: `?strict=1` and an active run already exists for an exclusive agent. */
  agentRunActive: 'agent_run_active',
  /** 429: the tenant already has `AGENT_MAX_ACTIVE_RUNS_PER_TENANT` runs queued, running or parked. */
  agentRunsLimit: 'agent_runs_limit',
  /**
   * 403: a domain's or plugin's route started an agent of another unit (`RequestCtx.startAgentRun`)
   * that it does not list in `dependsOn`. Its own agents and the core agents need no edge.
   */
  agentOutsideUnit: 'agent_outside_unit',
  /**
   * 403: `POST /api/agents/runs` or `/runs/batch` named an agent its unit's code alone starts
   * (`AgentMeta.startedBy: 'unit'`) and the person is no run admin of its unit; its unit's routes
   * start it through `RequestCtx.startAgentRun`.
   */
  agentUnitOnly: 'agent_unit_only',
  /** 400: `POST /api/agents/runs/batch` named an exclusive agent — one run at a time cannot batch. */
  agentExclusive: 'agent_exclusive',
  /** 400: an event name no installed plugin declares. */
  eventUnknown: 'event_unknown',
  /** 403: the agent does not opt in (`bindable`) to being started by this event. */
  agentNotBindable: 'agent_not_bindable',
  /** 429: the tenant's agent spend today has reached `AGENT_TENANT_DAILY_COST_USD`. */
  aiBudgetExceeded: 'ai_budget_exceeded',
  /** Event code, not a status: a run stopped because it reached its token or cost budget. */
  agentBudgetExceeded: 'agent_budget_exceeded',
  /** Event code, not a status: a run's tool loop ran out under its `policy` with no answer. */
  agentPolicyExhausted: 'agent_policy_exhausted',
  /** Event code, not a status: a tool loop's tools computed above the agent's `maxAutonomy`. */
  agentAutonomyExceeded: 'agent_autonomy_exceeded',
  /** 400: an autonomy limit above the agent's own `maxAutonomy` — a limit only lowers. */
  autonomyAboveCeiling: 'autonomy_above_ceiling',
  /** 404: an autonomy limit named an agent or unit that is not installed. */
  autonomyTargetNotFound: 'autonomy_target_not_found',
  /** 404: `DELETE` of an autonomy limit the organisation never set. */
  autonomyLimitNotFound: 'autonomy_limit_not_found',
  /**
   * A chat or MCP tool call refused by the organisation's autonomy limit on the tool's unit: a
   * tool result chat's model reads, a 403 tool error over MCP. Nothing ran.
   */
  autonomyLimited: 'autonomy_limited',
  /**
   * A call of an egress tool with a source rule (`Tool.egressGuard`) refused: its URL came from no
   * source the rule names, or carries a credential. A tool result chat's model reads, a 403 tool
   * error over MCP; an agent run asks a person instead for an unsourced URL. Nothing ran.
   */
  egressRefused: 'egress_refused',
  /**
   * The trifecta refused: one tool set holds organisation content and an egress tool with no
   * approval, source rule or recorded acceptance. An agent run's event code (nothing ran); in
   * chat, the result the refused tool answers.
   */
  trifectaRefused: 'trifecta_refused',
  /** Event code, not a status: a tool handed to a loop had no `egress` answer, so nothing ran. */
  toolEgressUnanswered: 'tool_egress_unanswered',
  /** Event code, not a status: a tool loop was handed no admission, so nothing ran. */
  toolLoopUnadmitted: 'tool_loop_unadmitted',
  /** Two keyed calls of one agent run shared a key in one attempt (`ctx.once`, a tool loop). */
  agentEffectKeyConflict: 'agent_effect_key_conflict',
  agentVersionChanged: 'agent_version_changed',
  agentChildFailed: 'agent_child_failed',
  /** 404: `POST /api/agui/run` was given a `threadId` that exists but is not this user's. */
  aguiThreadNotFound: 'agui_thread_not_found',
  /** 400: the last message of a `RunAgentInput` was not a user turn. */
  aguiLastMessageNotUser: 'agui_last_message_not_user',
  /** 400: `RunAgentInput.tools` was non-empty — frontend tools are not supported. */
  aguiClientToolsUnsupported: 'agui_client_tools_unsupported',
  /** 400: the user turn's content was not a usable string. */
  aguiUnsupportedContent: 'agui_unsupported_content',
  /** 409: the document's text is not available yet — its conversion job has not landed. */
  documentNotConverted: 'document_not_converted',
  /** 409: the document's conversion failed, so it has no text and never will without a re-upload. */
  documentConversionFailed: 'document_conversion_failed',
  /**
   * 404: the surface exists in the code but not in this deployment — a feature flag is off.
   * 404 rather than 403 on purpose: a 403 confirms the feature EXISTS, which is exactly what a
   * surface shipping dark must not reveal. Same class as `tenancy_mode_single`.
   */
  featureDisabled: 'feature_disabled',
  /**
   * 404: a domain or plugin this person may not open here — restricted to groups they are not in,
   * or turned off for the organisation. One code for both, at the same doors, so a 404 never says
   * which (nor that the unit exists).
   */
  domainUnavailable: 'domain_unavailable',
  /**
   * 409: the interrupt was already answered, declined or expired. Two people opening
   * the same approval is normal, so one gets a 200 and the other this — and the UI renders it as
   * "somebody else answered", not as an error.
   */
  interruptNotPending: 'interrupt_not_pending',
  /**
   * 409: a chat approval was already answered (a second Approve, or Approve after Cancel). The
   * call ran at most once; the card shows the outcome.
   */
  approvalNotPending: 'approval_not_pending',
  /** 409: a chat approval's time ran out, or the person wrote again first: ask again. */
  approvalExpired: 'approval_expired',
  /**
   * 409: the approved call may no longer run as asked: the tool is no longer offered to this
   * person in chat (the organisation's policy, trust, exposure, autonomy limit or the unit's door
   * changed), its URL is refused, or the stored input no longer matches what was asked about.
   * `details.reason` says which. Nothing ran.
   */
  approvalUnavailable: 'approval_unavailable',
  /**
   * 409: the assistant cannot go on from this chat approval: it is not answered yet, it lapsed, it
   * was already continued, or the person wrote again since. `details.reason` says which. Nothing
   * is streamed and the call never runs again.
   */
  approvalNotContinuable: 'approval_not_continuable',
  /** 409: the run is not parked, so there is nothing to resume. */
  runNotAwaitingInput: 'run_not_awaiting_input',
  /**
   * 409: the membership is managed by the OIDC issuer (`tenant_users.source = 'idp'`,
   * `OIDC_MANAGED_TENANCY`) — its role and its existence follow the issuer's claims and events, so
   * the app may neither edit nor remove it. Change it at the issuer.
   */
  idpManaged: 'idp_managed',
  /** 403: the caller already owns `MAX_OWNED_TENANTS_PER_USER` organisations. */
  tenantLimitReached: 'tenant_limit_reached',
  /**
   * 403: `TENANT_CREATION=admin_only`: only a global admin creates an organisation by hand
   * (`POST /api/tenants`); the app's own code and access-request approval still do.
   */
  tenantCreationAdminOnly: 'tenant_creation_admin_only',
  /**
   * 409: a unit's `onTenantDeleting` refused the organisation's deletion on purpose (a domain rule,
   * `details.unit` names it, `error` is its reason). No override reaches it, `force` included.
   */
  tenantDeletionRefused: 'tenant_deletion_refused',
  /**
   * 409: a unit's `onTenantDeleting` threw or outlived its time (`details.unit` names it; its error
   * text is never shown). A global admin's delete may `force` past it; the owner's may not.
   */
  tenantDeletionHookFailed: 'tenant_deletion_hook_failed',
  /** 409: another tenant is already linked to that OIDC issuer org (`tenants.external_org_id`). */
  externalOrgTaken: 'external_org_taken',
  /**
   * 409: a plugin's identity provider asserted the email of an existing account it has not proved
   * it may claim (no `linkByEmail`) — linking it would let one tenant's IdP take over that account.
   */
  accountExists: 'account_exists',
  /**
   * 403: the address's domain is not one `ALLOWED_EMAIL_DOMAINS` lists — an invitation to it, or
   * its acceptance. A sign-in lands on `/login?error=email_domain_not_allowed` instead.
   */
  emailDomainNotAllowed: 'email_domain_not_allowed',
  /** 409: `confirm` on a fact in conflict — settle it with `prefer` (use this one) or `reject`. */
  factConflicting: 'fact_conflicting',
  /**
   * 403: `prefer` would reject a fact the reader may not settle themselves — another person
   * reviews it, it has no reviewer, or another person confirmed it. An admin decides the conflict.
   */
  factConflictNeedsAdmin: 'fact_conflict_needs_admin',
  /** 409: `replace` on a fact nothing disagrees with. */
  factNotConflicting: 'fact_not_conflicting',
  /** 400: `change` to a value the key does not take. */
  factValueInvalid: 'fact_value_invalid',
  /** 400: `change` to what one of the current values already says. */
  factValueUnchanged: 'fact_value_unchanged',
  /** 409: `undo` on a fact nobody decided about. */
  factNothingToUndo: 'fact_nothing_to_undo',
  /** 400: `replace` from a day that does not fit the dates the facts have. */
  factSinceInvalid: 'fact_since_invalid',
  /** 409: the fact is `rejected` or `superseded` — history, nothing left to review. */
  factNotReviewable: 'fact_not_reviewable',
  /** 409: an organisation may not turn this feature on or off: whoever runs the app decides it. */
  featureNotYoursToSet: 'feature_not_yours_to_set',
  /** 409: the staging entity was already merged or promoted, so it cannot be merged or promoted again. */
  entitySettled: 'entity_settled',
  /** 400: a merge or promote target that does not exist in this tenant (or is not of the same type). */
  entityTargetNotFound: 'entity_target_not_found',
  /** 400: promote on an entity type with no domain table or resolver — there is no row to promote to. */
  entityTypeNotPromotable: 'entity_type_not_promotable',
  /**
   * 401 on `/mcp`: no access token, or one that is unknown, expired, revoked, issued for another
   * URL, or whose connection has lapsed. The `WWW-Authenticate` challenge says where to sign in.
   */
  invalidToken: 'invalid_token',
  /** 403 on `/mcp`: the organisation has MCP turned off (its connections are suspended, not revoked). */
  mcpDisabled: 'mcp_disabled',
  /**
   * 403 on `/mcp`: the person may not use a client here — no longer a member, a support role, or
   * outside the organisation's "who can connect" policy. Never 401: signing in again changes nothing.
   */
  mcpNotAllowed: 'mcp_not_allowed',
  /**
   * 403: a confined role (`AddedRole.confinedTo`) reached outside its paths, through the
   * WebSocket, or with an API key or an MCP token. Never 401: signing in again changes nothing.
   */
  roleConfined: 'role_confined',
  /**
   * 403: a tool asked to act as the person behind it (`ToolCtx.asPerson`) where there is none to act
   * as: an agent run, whoever started it.
   */
  toolNeedsPerson: 'tool_needs_person',
  /** 403: a tool called over an AI client that may only read tried to change something. */
  readOnlyConnection: 'read_only_connection',
  /** 400 on `POST /api/uploads`: no core target and no installed plugin's has that id. */
  unknownUploadTarget: 'unknown_upload_target',
  /** 410 on confirm (or the local `PUT`): the upload's URL expired; the object, if any, is gone. */
  uploadExpired: 'upload_expired',
  /** 400 on confirm: nothing arrived at the upload's URL. */
  uploadMissing: 'upload_missing',
  /**
   * 400 on confirm: what arrived is not what was declared — another size or `Content-Type`. The
   * object is deleted; start a new upload.
   */
  uploadMismatch: 'upload_mismatch',
  /**
   * 409 on `POST /api/uploads`: an object is already stored at the key the target answered, so no
   * URL is handed out — an upload never overwrites what is there.
   */
  uploadKeyExists: 'upload_key_exists',
  /**
   * 500 on `POST /api/uploads`: the target answered a storage key it may not use — outside the
   * tenant's prefix, or, for a plugin, outside `tenants/<tenantId>/<pluginId>/` or without the
   * upload id. A bug in the target, never the client's; nothing is recorded.
   */
  uploadKeyInvalid: 'upload_key_invalid',
} as const

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES]
