/**
 * The products of an integration that has several (Google: Calendar, Drive…): a switch for each, and
 * apart from them the tools of those that are on, one product at a time. A product's tools are chosen
 * as any integration's are (`McpToolPicker`); only their names carry the product, which no screen shows.
 */
import { WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import type {
  IntegrationDeclaredTools,
  IntegrationProductState,
} from '@rocketflare/kit-contracts/integrations'
import { useId, useState } from 'react'
import { useUpdateIntegrationInstallation } from '../../hooks/useIntegrations'
import { EmptyState, SettingToggle } from '../shared'
import { CardSection } from './CardSection'
import { McpToolPicker } from './McpToolPicker'

/** One product's tools out of the integration's, by the names its own server gives them. */
function toolsOf(
  list: IntegrationDeclaredTools,
  product: IntegrationProductState
): IntegrationDeclaredTools {
  const prefix = `${product.key}.`
  const own = (name: string) => name.startsWith(prefix)
  return {
    policy: list.policy,
    ...(list.appTools && { appTools: true as const }),
    fetchedAt: product.fetchedAt,
    tools: list.tools
      .filter(t => own(t.name))
      .map(t => ({ ...t, name: t.name.slice(prefix.length) })),
    missing: list.missing.filter(own).map(name => name.slice(prefix.length)),
  }
}

export function IntegrationProducts({
  integrationId,
  title,
  products,
  signsIn,
}: {
  integrationId: string
  title: string
  products: readonly IntegrationProductState[]
  /** A sign-in gives permissions one by one; a key already has its own. */
  signsIn: boolean
}) {
  const update = useUpdateIntegrationInstallation()
  return (
    <CardSection
      title="Products"
      description={`Choose what people may use with their ${title} account.${signsIn ? ' Someone already connected may be asked to reconnect for a product you turn on.' : ''} One you turn off stops at once.`}
    >
      {/* One child: each row brings its own padding, and the section would space them apart again. */}
      <div>
        {products.map(product => (
          <SettingToggle
            key={product.key}
            id={`integration-${integrationId}-${product.key}`}
            label={product.title}
            description={product.permissions.join('. ')}
            checked={product.on}
            disabled={update.isPending}
            onChange={on =>
              update.mutate({
                integrationId,
                body: { policy: { servers: { [product.key]: on } } },
              })
            }
          />
        ))}
      </div>
    </CardSection>
  )
}

/** The tools of one product that is on, and a choice of which when there are several. */
export function IntegrationProductTools({
  integrationId,
  title,
  products,
  tools,
  own = false,
}: {
  integrationId: string
  title: string
  products: readonly IntegrationProductState[]
  tools: IntegrationDeclaredTools
  /** On My connections: a person sets them for the account they connected. */
  own?: boolean
}) {
  const selectId = useId()
  const [chosen, setChosen] = useState<string | null>(null)
  const on = products.filter(p => p.on)
  const product = on.find(p => p.key === chosen) ?? on[0]
  if (!product) {
    return (
      <EmptyState
        icon={WrenchScrewdriverIcon}
        message="No product is on"
        description={
          own
            ? 'Your administrator has not turned any on yet.'
            : 'Turn one on under Products to choose how its tools may be used.'
        }
      />
    )
  }
  return (
    <div className="space-y-4">
      {on.length > 1 && (
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={selectId} className="text-sm font-medium">
            Product
          </label>
          <select
            id={selectId}
            className="select select-sm w-56 pointer-coarse:min-h-11"
            value={product.key}
            onChange={e => setChosen(e.target.value)}
          >
            {on.map(p => (
              <option key={p.key} value={p.key}>
                {p.title}
              </option>
            ))}
          </select>
        </div>
      )}
      <McpToolPicker
        key={product.key}
        title={`${title} ${product.title}`}
        heading={`${product.title} tools`}
        policy={tools.policy}
        declared={{ integrationId, list: toolsOf(tools, product), prefix: `${product.key}.`, own }}
      />
    </div>
  )
}
