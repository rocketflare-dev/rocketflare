/** Tenant API keys. The plaintext exists only in the create response — show it once. */
import {
  type ApiKeyScope,
  type CreateApiKeyRequest,
  createApiKeyRequestSchema,
} from '@rocketflare/kit-contracts/identity/api-keys'
import {
  createApiKeyRoute,
  listApiKeysRoute,
  revokeApiKeyRoute,
} from '@rocketflare/kit-contracts/routes/keys'
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { cleanFilters, queryKeys } from '../api/query-keys'
import { callRoute } from '../api/route-call'
import { fieldErrorFor } from '../components/shared'

/** The page member of the contract's answer: this server always pages. */
const apiKeysResponseSchema = listApiKeysRoute.response.options[1]

export interface ApiKeysFilters {
  page?: number
  pageSize?: number
}

export function apiKeysQueryOptions(filters: ApiKeysFilters = {}) {
  return queryOptions({
    queryKey: [...queryKeys.keys.all, cleanFilters(filters)] as const,
    queryFn: () =>
      callRoute(listApiKeysRoute, { query: filters }, { schema: apiKeysResponseSchema }),
    placeholderData: keepPreviousData,
  })
}

export function useApiKeys(filters: ApiKeysFilters = {}) {
  return useQuery(apiKeysQueryOptions(filters))
}

export function useCreateApiKey() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: CreateApiKeyRequest) => callRoute(createApiKeyRoute, { body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.keys.all }),
  })
}

export function useRevokeApiKey() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string): Promise<unknown> => callRoute(revokeApiKeyRoute, { params: { id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.keys.all }),
  })
}

const DEFAULT_SCOPES: ApiKeyScope[] = ['read', 'write']

/**
 * The create-key form: name, scopes (read and write by default), an optional expiry date, checked
 * with `createApiKeyRequestSchema` before it is sent. `plaintext` is the new key from the create
 * answer: the only time it exists, so the screen shows it once. `reset()` empties everything.
 */
export function useCreateApiKeyForm() {
  const create = useCreateApiKey()
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<ApiKeyScope[]>(DEFAULT_SCOPES)
  const [expiresAt, setExpiresAt] = useState('')
  const [issues, setIssues] = useState<{ path: PropertyKey[]; message: string }[]>()
  const [plaintext, setPlaintext] = useState<string | null>(null)

  const reset = () => {
    setName('')
    setScopes(DEFAULT_SCOPES)
    setExpiresAt('')
    setIssues(undefined)
    setPlaintext(null)
  }

  const toggleScope = (scope: ApiKeyScope) =>
    setScopes(prev => (prev.includes(scope) ? prev.filter(s => s !== scope) : [...prev, scope]))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const parsed = createApiKeyRequestSchema.safeParse({
      name,
      scopes,
      expiresAt: expiresAt ? new Date(expiresAt) : null,
    })
    if (!parsed.success) return setIssues(parsed.error.issues)
    setIssues(undefined)
    create.mutate(parsed.data, { onSuccess: result => setPlaintext(result.key) })
  }

  return {
    name,
    setName,
    scopes,
    toggleScope,
    expiresAt,
    setExpiresAt,
    plaintext,
    submit,
    reset,
    pending: create.isPending,
    err: (field: string) => fieldErrorFor(issues, field),
  }
}
