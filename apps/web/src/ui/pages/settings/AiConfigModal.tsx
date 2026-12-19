/**
 * Add / edit one AI provider row: the layout of `useAiConfigForm` (`hooks/useAiConfigForm.ts`,
 * which holds the state and the rules — presets, the kept key, validation, Test connection). Fields
 * follow the catalog's `needsApiKey` / `needsBaseUrl` / `supportsThinking` / `supportsServiceTier`.
 *
 * The label is the upsert key `(tenant, scope, label)`: it is read-only on edit — renaming would
 * create a second row rather than rename this one.
 */
import {
  type AiConfig,
  type AiProvider,
  type AiScope,
  modelNoticeText,
  type TestAiConfigResponse,
  THINKING_ANSWER_HEADROOM,
  THINKING_MAX_BUDGET,
  THINKING_MIN_BUDGET,
} from '@rocketflare/kit-contracts/ai/config'
import { FieldError, Modal } from '@rocketflare/kit-ui/components/shared'
import type { AiProviderInfo } from '@rocketflare/kit-ui/hooks/useAiConfig'
import { OTHER_MODEL, useAiConfigForm } from '@rocketflare/kit-ui/hooks/useAiConfigForm'

const SCOPE_LABEL: Record<AiScope, string> = {
  chat: 'chat',
  embeddings: 'embeddings',
  decisions: 'decisions',
  rerank: 'reranker',
}

/** Per-provider vocabulary hint for the free-text tier (the server sends it verbatim). */
const TIER_HINT: Partial<Record<AiProvider, string>> = {
  anthropic: 'auto · standard_only',
  anthropic_compatible: 'default · flex · priority (Fireworks)',
}

export function TestVerdict({ result }: { result: TestAiConfigResponse }) {
  if (result.ok) {
    return (
      <p className="text-xs text-success" role="status">
        <span className="font-medium">Connected</span> in {result.latencyMs.toLocaleString()} ms ·{' '}
        <span className="font-mono">{result.model}</span>
      </p>
    )
  }
  return (
    <p className="text-xs text-error" role="status">
      <span className="font-medium">Connection failed</span>
      {result.error && <> · {result.error}</>}
      {result.code && <span className="text-muted"> ({result.code})</span>}
    </p>
  )
}

interface AiConfigModalProps {
  open: boolean
  onClose: () => void
  scope: AiScope
  providers: AiProviderInfo[]
  /** Editing this row; `null` = adding. */
  editing: AiConfig | null
  /** Whether the scope already has a default (a first row is always made default). */
  scopeHasDefault: boolean
}

export function AiConfigModal(props: AiConfigModalProps) {
  // Remount the form per open/target so state never leaks between rows.
  if (!props.open) return null
  return <AiConfigForm key={props.editing?.id ?? 'new'} {...props} />
}

function AiConfigForm({
  open,
  onClose,
  scope,
  providers,
  editing,
  scopeHasDefault,
}: AiConfigModalProps) {
  const {
    offered,
    info,
    presets,
    preset,
    isChat,
    keepsKey,
    defaultModel,
    traits,
    offersThinking,
    takesBudget,
    options,
    modelNotice,
    fields,
    chooseModel,
    changeProvider,
    applyPreset,
    submit,
    saving,
    testable,
    testing,
    runTest,
    verdict,
    err,
  } = useAiConfigForm({ scope, providers, editing, scopeHasDefault, onSaved: onClose })
  const {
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
    thinkingEnabled,
    setThinkingEnabled,
    thinkingBudget,
    setThinkingBudget,
    serviceTier,
    setServiceTier,
  } = fields

  return (
    // ui-allow reflex-modal: a provider is a short-lived edit from the settings table; the fields are one credential and leaving the table loses its context
    <Modal
      open={open}
      onClose={onClose}
      title={`${editing ? 'Edit' : 'Add'} ${SCOPE_LABEL[scope]} provider`}
      className="max-w-xl"
      actions={
        <>
          <button
            type="button"
            className="btn btn-sm btn-ghost mr-auto"
            onClick={runTest}
            disabled={!testable || testing}
            title={testable ? undefined : 'Enter a model and an API key to test'}
          >
            {testing ? 'Testing…' : 'Test connection'}
          </button>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            form="ai-config-form"
            className="btn btn-sm btn-primary"
            disabled={saving}
          >
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add provider'}
          </button>
        </>
      }
    >
      <form id="ai-config-form" onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="ai-provider" className="label text-sm font-medium">
              Provider
            </label>
            <select
              id="ai-provider"
              className="select select-sm w-full"
              value={provider}
              onChange={e => changeProvider(e.target.value as AiProvider)}
            >
              {offered.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="ai-label" className="label text-sm font-medium">
              Label
            </label>
            <input
              id="ai-label"
              className={`input input-sm w-full ${err('label') ? 'input-error' : ''}`}
              value={label}
              onChange={e => setLabel(e.target.value)}
              placeholder="e.g. Production"
              readOnly={editing !== null}
              aria-invalid={err('label') ? true : undefined}
            />
            {editing ? (
              <p className="text-xs text-muted mt-1">
                The label identifies this entry; delete and re-add to rename it.
              </p>
            ) : (
              <FieldError message={err('label')} />
            )}
          </div>
        </div>

        {presets.length > 0 && (
          <div>
            <p className="text-sm font-medium mb-1.5">Presets</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Presets">
              {presets.map(p => (
                <button
                  key={p.id}
                  type="button"
                  className={`btn btn-xs ${preset?.id === p.id ? 'btn-primary' : 'btn-outline'}`}
                  aria-pressed={preset?.id === p.id}
                  onClick={() => applyPreset(p)}
                >
                  {p.name}
                </button>
              ))}
            </div>
            {preset?.note && <p className="text-xs text-muted mt-1.5">{preset.note}</p>}
          </div>
        )}

        {info?.needsBaseUrl && (
          <div>
            <label htmlFor="ai-base-url" className="label text-sm font-medium">
              Base URL
            </label>
            <input
              id="ai-base-url"
              type="url"
              className={`input input-sm w-full font-mono ${err('baseUrl') ? 'input-error' : ''}`}
              value={baseUrl}
              onChange={e => setBaseUrl(e.target.value)}
              placeholder="https://…"
              aria-invalid={err('baseUrl') ? true : undefined}
            />
            <FieldError message={err('baseUrl')} />
          </div>
        )}

        {info?.needsApiKey && (
          <div>
            <label htmlFor="ai-api-key" className="label text-sm font-medium">
              API key{' '}
              {keepsKey && <span className="font-normal text-muted">(leave blank to keep)</span>}
            </label>
            <input
              id="ai-api-key"
              type="password"
              autoComplete="off"
              className={`input input-sm w-full font-mono ${err('apiKey') ? 'input-error' : ''}`}
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
              placeholder={keepsKey ? '••••••••' : 'Paste the provider key'}
              aria-invalid={err('apiKey') ? true : undefined}
            />
            <FieldError message={err('apiKey')} />
          </div>
        )}

        <div>
          <label htmlFor="ai-model" className="label text-sm font-medium">
            Model
          </label>
          {options.length > 0 && (
            <select
              id="ai-model"
              className={`select select-sm w-full font-mono ${err('model') ? 'select-error' : ''}`}
              value={freeModel ? OTHER_MODEL : model}
              onChange={e => chooseModel(e.target.value)}
              aria-invalid={err('model') ? true : undefined}
            >
              {options.map(m => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              {!info?.modelsFixed && <option value={OTHER_MODEL}>Other — enter a model id…</option>}
            </select>
          )}
          {(options.length === 0 || freeModel) && (
            <input
              id={options.length > 0 ? 'ai-model-other' : 'ai-model'}
              aria-label={options.length > 0 ? 'Model id' : undefined}
              // Off: the browser would otherwise offer ids typed against OTHER providers, and a
              // `@cf/…` suggestion under Anthropic reads as a model this form can use.
              autoComplete="off"
              spellCheck={false}
              className={`input input-sm w-full font-mono ${options.length > 0 ? 'mt-2' : ''} ${
                err('model') ? 'input-error' : ''
              }`}
              value={model}
              onChange={e => setModel(e.target.value)}
              placeholder={defaultModel || 'model id as the endpoint names it'}
              aria-invalid={err('model') ? true : undefined}
            />
          )}
          {defaultModel && (
            <p className="text-xs text-muted mt-1">
              Default for this provider: <span className="font-mono">{defaultModel}</span>
            </p>
          )}
          {modelNotice && (
            <p
              className={`text-xs mt-1 ${
                modelNotice.kind === 'retired'
                  ? 'text-error'
                  : modelNotice.kind === 'retiring'
                    ? 'text-warning'
                    : 'text-muted'
              }`}
            >
              {modelNoticeText(modelNotice)}
            </p>
          )}
          <FieldError message={err('model')} />
        </div>

        {offersThinking && (
          <div>
            <label className="label cursor-pointer justify-start gap-3">
              <input
                type="checkbox"
                className="toggle toggle-sm toggle-primary"
                checked={thinkingEnabled}
                onChange={e => setThinkingEnabled(e.target.checked)}
              />
              <span className="text-sm font-medium">
                {takesBudget ? 'Extended thinking' : 'Thinking'}
              </span>
            </label>
            {thinkingEnabled && takesBudget ? (
              <div className="mt-1.5">
                <label htmlFor="ai-thinking-budget" className="sr-only">
                  Thinking budget in tokens
                </label>
                <input
                  id="ai-thinking-budget"
                  type="number"
                  className={`input input-sm w-44 ${err('thinking') ? 'input-error' : ''}`}
                  min={THINKING_MIN_BUDGET}
                  max={THINKING_MAX_BUDGET}
                  step={256}
                  value={thinkingBudget}
                  onChange={e => setThinkingBudget(e.target.value)}
                  placeholder={`${THINKING_MIN_BUDGET}–${THINKING_MAX_BUDGET}`}
                  aria-invalid={err('thinking') ? true : undefined}
                />
                <p className="text-xs text-muted mt-1">
                  Reasoning tokens bill as output; keep at least {THINKING_ANSWER_HEADROOM} tokens
                  of answer room above the budget.
                </p>
                <FieldError message={err('thinking')} />
              </div>
            ) : thinkingEnabled ? (
              <p className="text-xs text-muted">
                The model decides how much to think, at its default effort. Reasoning tokens bill as
                output.
              </p>
            ) : traits.thinksAnyway ? (
              <p className="text-xs text-muted">
                This model always reasons and cannot be switched off — off sends the lowest setting
                it accepts. Reasoning tokens bill as output.
              </p>
            ) : (
              <p className="text-xs text-muted">
                Off by default and sent explicitly — a reasoning model would otherwise bill for
                thinking this surface discards.
              </p>
            )}
          </div>
        )}

        {isChat && info?.supportsServiceTier && (
          <div>
            <label htmlFor="ai-service-tier" className="label text-sm font-medium">
              Service tier <span className="font-normal text-muted">(optional)</span>
            </label>
            <input
              id="ai-service-tier"
              className={`input input-sm w-full font-mono ${err('serviceTier') ? 'input-error' : ''}`}
              value={serviceTier}
              onChange={e => setServiceTier(e.target.value)}
              placeholder={TIER_HINT[provider] ?? 'provider default'}
              aria-invalid={err('serviceTier') ? true : undefined}
            />
            <p className="text-xs text-muted mt-1">
              Sent verbatim as <span className="font-mono">service_tier</span>; blank lets the
              provider decide.
            </p>
            <FieldError message={err('serviceTier')} />
          </div>
        )}

        <label className="label cursor-pointer justify-start gap-3">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={isDefault}
            disabled={editing?.isDefault || !scopeHasDefault}
            onChange={e => setIsDefault(e.target.checked)}
          />
          <span className="text-sm">
            Use as the default {SCOPE_LABEL[scope]} provider
            {!scopeHasDefault && (
              <span className="text-muted">
                {' '}
                (the first entry in a scope is always the default)
              </span>
            )}
          </span>
        </label>

        {verdict && <TestVerdict result={verdict} />}
      </form>
    </Modal>
  )
}
