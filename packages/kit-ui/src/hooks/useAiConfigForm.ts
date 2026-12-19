/**
 * The AI provider form's state and rules (add or edit one `ai_configs` row), so the settings screen
 * only lays the fields out:
 *
 * - provider → preset chips (`presetsFor`) fill base URL and model; switching provider resets the
 *   vendor-specific fields (base URL, model, tier, thinking) to the safe defaults;
 * - the API key is write-only: an edit KEEPS the stored one while the provider and the endpoint are
 *   unchanged (`keepsKey`), and asks for it again when either changes;
 * - the body is the contract's (`upsertAiConfigRequestSchema`) plus the three provider rules the
 *   schema alone cannot state (base URL, key, thinking budget); `serviceTier` is always sent when
 *   the provider has tiers, `''` included, because that is how an edit clears one;
 * - "Test connection" sends the inline candidate when a key is typed (or none is needed), else the
 *   saved row when its key is kept, else nothing (`testable` is false).
 */
import {
  type AiConfig,
  type AiProvider,
  type AiScope,
  defaultModelFor,
  type ModelNotice,
  modelNotice as noticeFor,
  type ProviderPreset,
  presetsFor,
  REASONING_LEVELS,
  type ReasoningLevel,
  sameAiEndpoint,
  type TestAiConfigRequest,
  type TestAiConfigResponse,
  type ThinkingSetting,
  type UpsertAiConfigRequest,
  upsertAiConfigRequestSchema,
} from '@rocketflare/kit-contracts/ai/config'
import {
  type ModelTraits,
  modelTraits,
  type ReasoningControl,
  reasoningControl,
  reasoningValue,
  type ThinkingIssue,
  thinkingIssue,
} from '@rocketflare/kit-contracts/ai/internal/models'
import { type FormEvent, useState } from 'react'
import { fieldErrorFor } from '../components/shared'
import {
  type AiProviderInfo,
  providersForScope,
  useTestAiConfig,
  useUpsertAiConfig,
} from './useAiConfig'

type Issue = { path: PropertyKey[]; message: string }

/** The model select's escape hatch to free text. A sentinel, because '' is itself a legal model id. */
export const OTHER_MODEL = '\u0000other'

export interface AiConfigFormInput {
  scope: AiScope
  providers: AiProviderInfo[]
  /** Editing this row; `null` = adding. */
  editing: AiConfig | null
  /** Whether the scope already has a default (a first row is always made default). */
  scopeHasDefault: boolean
  /** Called once the row is saved. */
  onSaved: () => void
}

function infoFor(providers: AiProviderInfo[], id: AiProvider): AiProviderInfo | undefined {
  return providers.find(p => p.id === id)
}

export function useAiConfigForm({
  scope,
  providers,
  editing,
  scopeHasDefault,
  onSaved,
}: AiConfigFormInput) {
  const offered = providersForScope(providers, scope)
  const upsert = useUpsertAiConfig()
  const test = useTestAiConfig()

  const [provider, setProvider] = useState<AiProvider>(
    editing?.provider ?? offered[0]?.id ?? 'anthropic'
  )
  const [label, setLabel] = useState(editing?.label ?? '')
  const [baseUrl, setBaseUrl] = useState(editing?.baseUrl ?? '')
  const [model, setModel] = useState(editing?.model ?? defaultModelFor(provider, scope))
  /** The model field is free text rather than a pick from the list. */
  const [freeModel, setFreeModel] = useState(false)
  const [apiKey, setApiKey] = useState('')
  const [isDefault, setIsDefault] = useState(editing?.isDefault ?? !scopeHasDefault)
  const [reasoning, setReasoning] = useState<ReasoningChoice>(() => storedChoice(editing))
  /** A budget that is no level: one saved before levels, kept as "Custom" until another is picked. */
  const [storedBudget, setStoredBudget] = useState<number | undefined>(
    !editing?.thinking.level ? editing?.thinking.budgetTokens : undefined
  )
  const [serviceTier, setServiceTier] = useState(editing?.serviceTier ?? '')
  const [preset, setPreset] = useState<ProviderPreset | null>(null)
  const [issues, setIssues] = useState<Issue[]>()
  const [verdict, setVerdict] = useState<TestAiConfigResponse | null>(null)

  const info = infoFor(offered, provider)
  // By scope too: a rerank preset (Fireworks, Cohere, Voyage `/rerank`) is no chat endpoint.
  const presets = presetsFor(provider, scope)
  const isChat = scope === 'chat'
  const providerSwitched = editing !== null && editing.provider !== provider
  const endpointChanged = editing !== null && !sameAiEndpoint(editing.baseUrl, baseUrl.trim())
  const keepsKey = Boolean(editing?.hasCredential) && !providerSwitched && !endpointChanged
  // By scope: a chat config must not offer an embeddings model, or the other way round.
  const suggestions = info?.suggestedModels?.[scope] ?? []
  const defaultModel = defaultModelFor(provider, scope)
  // What the switch means depends on the MODEL: a budget only where it takes one (Claude ≤ 4.5,
  // compatible vendors), and some models think whatever the switch says (Opus 5.5, Fable).
  const traits: ModelTraits = modelTraits(provider, model.trim() || defaultModel)
  // What reasoning means is per MODEL: which levels it offers and what each sends.
  const control = reasoningControl(provider, model.trim() || defaultModel)
  const offersReasoning = isChat && Boolean(info?.supportsThinking) && control.kind !== 'none'
  const reasoningOptions = reasoningChoices(
    control,
    reasoning === 'custom' ? storedBudget : undefined
  )
  // A stored model that has since left the list stays selectable: an edit must never quietly move a
  // config to a model its owner did not pick. Appended, so the catalog order is what people read.
  const options =
    model && suggestions.length > 0 && !suggestions.includes(model)
      ? [...suggestions, model]
      : suggestions
  // What to say about the model: a vendor retirement whatever was typed; "no longer offered" only
  // for the config's own stored model, never for an id someone has just typed under "Other".
  const found = noticeFor(provider, model.trim(), suggestions)
  const storedModel =
    editing !== null && editing.provider === provider && editing.model === model.trim()
  const modelNotice: ModelNotice | null =
    found?.kind === 'not_offered' && !storedModel ? null : found

  /** Pick a listed model, or switch the field to free text (`modelsFixed` providers have neither). */
  const chooseModel = (next: string) => {
    if (next === OTHER_MODEL) {
      setFreeModel(true)
      setModel('')
      return
    }
    setFreeModel(false)
    setModel(next)
  }

  const changeProvider = (next: AiProvider) => {
    setProvider(next)
    setPreset(null)
    setBaseUrl('')
    setFreeModel(false)
    setModel(defaultModelFor(next, scope))
    // Tiers and budgets are not portable between vendors: back to the safe defaults.
    setServiceTier('')
    setReasoning('off')
    setVerdict(null)
  }

  const applyPreset = (p: ProviderPreset) => {
    setPreset(p)
    setBaseUrl(p.baseUrl)
    setFreeModel(false)
    setModel(p.defaultModel)
    if (!label) setLabel(p.name)
  }

  /** The stored `thinking` the reasoning choice becomes for this model. */
  const thinkingBody = (): ThinkingSetting => {
    if (reasoning === 'off' || !offersReasoning) return { enabled: false }
    if (reasoning === 'custom')
      return storedBudget ? { enabled: true, budgetTokens: storedBudget } : { enabled: false }
    const value = reasoningValue(control, reasoning)
    return {
      enabled: true,
      level: reasoning,
      ...(control.kind === 'budget' && typeof value === 'number' && { budgetTokens: value }),
    }
  }

  /** The request body as the contract expresses it; `undefined` fields are omitted. */
  const buildBody = (): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      scope,
      label: label.trim(),
      provider,
      model: model.trim(),
    }
    if (baseUrl.trim()) body.baseUrl = baseUrl.trim()
    if (apiKey) body.apiKey = apiKey
    if (isDefault) body.isDefault = true
    if (isChat && info?.supportsThinking) body.thinking = thinkingBody()
    // Always sent when the provider has tiers, '' included — that is how an edit CLEARS one.
    if (isChat && info?.supportsServiceTier) body.serviceTier = serviceTier.trim()
    return body
  }

  const validate = (body: Record<string, unknown>): UpsertAiConfigRequest | null => {
    const parsed = upsertAiConfigRequestSchema.safeParse(body)
    const found: Issue[] = parsed.success ? [] : [...parsed.error.issues]
    if (info?.needsBaseUrl && !baseUrl.trim()) {
      found.push({ path: ['baseUrl'], message: `${info.name} requires a base URL` })
    }
    if (info?.needsApiKey && !apiKey && !keepsKey) {
      found.push({
        path: ['apiKey'],
        message: providerSwitched
          ? `The stored key belongs to ${editing?.provider}; enter one for ${info.name}`
          : endpointChanged
            ? 'The stored key was entered for another base URL; enter it again for this one'
            : 'An API key is required',
      })
    }
    // The server's own rule (`thinkingIssue`), so the form never refuses what the server takes.
    const issue = isChat
      ? thinkingIssue(provider, model.trim(), Boolean(info?.supportsThinking), thinkingBody())
      : null
    if (issue) found.push({ path: ['thinking'], message: THINKING_ISSUE_TEXT[issue] })
    if (found.length > 0) {
      setIssues(found)
      return null
    }
    setIssues(undefined)
    return parsed.success ? parsed.data : null
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const body = validate(buildBody())
    if (!body) return
    upsert.mutate(body, { onSuccess: onSaved })
  }

  /** Inline candidate when we hold a key (or none is needed); the saved row when the key is kept. */
  const testRequest = (): TestAiConfigRequest | null => {
    if (!model.trim()) return null
    if (apiKey || !info?.needsApiKey) {
      return {
        scope,
        provider,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim(),
        apiKey: apiKey || undefined,
      }
    }
    if (editing && keepsKey) return { configId: editing.id }
    return null
  }
  const testable = testRequest() !== null

  const runTest = () => {
    const body = testRequest()
    if (!body) return
    setVerdict(null)
    test.mutate(body, { onSuccess: setVerdict })
  }

  return {
    offered,
    info,
    presets,
    preset,
    isChat,
    keepsKey,
    defaultModel,
    traits,
    offersReasoning,
    reasoningOptions,
    /** @deprecated Use `offersReasoning`. */
    offersThinking: offersReasoning,
    /** @deprecated Use `reasoningOptions`: a budget model's levels carry their tokens. */
    takesBudget: control.kind === 'budget',
    /** The model reasons whatever the setting: its first choice is Default, the provider's own. */
    alwaysReasons: !control.canTurnOff,
    options,
    modelNotice,
    fields: {
      provider,
      label,
      setLabel,
      baseUrl,
      setBaseUrl,
      model,
      setModel,
      freeModel,
      apiKey,
      setApiKey,
      isDefault,
      setIsDefault,
      reasoning,
      setReasoning,
      /** @deprecated Use `reasoning`: on is any choice but `'off'`. */
      thinkingEnabled: reasoning !== 'off',
      /** @deprecated Use `setReasoning`: on picks Standard. */
      setThinkingEnabled: (on: boolean) => setReasoning(on ? 'standard' : 'off'),
      /** @deprecated Use `reasoning`; a budget model's level carries its tokens. */
      thinkingBudget: storedBudget ? String(storedBudget) : '',
      /** @deprecated Use `setReasoning`: a typed budget becomes the Custom choice. */
      setThinkingBudget: (value: string) => {
        const tokens = Number.parseInt(value, 10)
        setStoredBudget(tokens > 0 ? tokens : undefined)
        setReasoning(tokens > 0 ? 'custom' : 'standard')
      },
      serviceTier,
      setServiceTier,
    },
    chooseModel,
    changeProvider,
    applyPreset,
    submit,
    saving: upsert.isPending,
    testable,
    testing: test.isPending,
    runTest,
    verdict,
    /** The message for one field, from the last refused submit. */
    err: (field: string) => fieldErrorFor(issues, field),
  }
}

/** The form's reasoning choice: off, a level, or a budget saved before levels. */
export type ReasoningChoice = 'off' | ReasoningLevel | 'custom'

const LEVEL_LABELS: Record<ReasoningLevel, string> = {
  light: 'Light',
  standard: 'Standard',
  deep: 'Deep',
  max: 'Maximum',
}

/** One option of the reasoning picker: its value, its name, and what it means on this model. */
export interface ReasoningOptionView {
  value: ReasoningChoice
  label: string
  detail: string
}

/**
 * The picker's options for a model: Off (or, where the model cannot stop, its Default: the provider's
 * recommended depth), each level
 * the model offers with what it sends ("8,192 tokens", "high effort"), and a stored budget saved
 * before levels as Custom.
 */
export function reasoningChoices(
  control: ReasoningControl,
  customBudget?: number
): ReasoningOptionView[] {
  const options: ReasoningOptionView[] = [
    control.canTurnOff
      ? { value: 'off', label: 'Off', detail: 'no reasoning' }
      : { value: 'off', label: 'Default', detail: "the provider's recommended depth" },
  ]
  for (const level of REASONING_LEVELS) {
    const option = control.levels.find(o => o.level === level)
    if (!option) continue
    options.push({
      value: level,
      label: LEVEL_LABELS[level],
      detail:
        typeof option.value === 'number'
          ? `${option.value.toLocaleString('en-US')} tokens`
          : `${option.value} effort`,
    })
  }
  if (customBudget) {
    options.push({
      value: 'custom',
      label: 'Custom',
      detail: `${customBudget.toLocaleString('en-US')} tokens`,
    })
  }
  return options
}

/** A stored row's choice: its level, a budget saved before levels, or Standard for a bare "on". */
function storedChoice(editing: AiConfig | null | undefined): ReasoningChoice {
  const thinking = editing?.thinking
  if (!thinking?.enabled) return 'off'
  if (thinking.level) return thinking.level
  return thinking.budgetTokens ? 'custom' : 'standard'
}

const THINKING_ISSUE_TEXT: Record<ThinkingIssue, string> = {
  unsupported: 'This model has no reasoning setting',
  level_unavailable: 'This model does not offer that reasoning level: pick another',
  budget_required: 'Pick a reasoning level',
  budget_too_large: 'That budget is above what this model takes: pick a level',
}
