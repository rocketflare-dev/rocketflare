/**
 * The products of an integration that has several (Google: Calendar, Drive…): a switch for each,
 * then the tools of each that is on. A product's tools are chosen as any integration's are
 * (`McpToolPicker`); only their names carry the product, which no screen shows.
 */
import type {
  IntegrationDeclaredTools,
  IntegrationProductState,
} from '@rocketflare/kit-contracts/integrations'
import { useUpdateIntegrationInstallation } from '../../hooks/useIntegrations'
import { SettingToggle } from '../shared'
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
  tools,
}: {
  integrationId: string
  title: string
  products: readonly IntegrationProductState[]
  tools: IntegrationDeclaredTools
}) {
  const update = useUpdateIntegrationInstallation()
  return (
    <>
      <CardSection
        title="Products"
        description={`Choose what people may use with their ${title} account. Someone already connected is asked to reconnect for a product you turn on. One you turn off stops at once.`}
      >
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
      </CardSection>
      {products
        .filter(product => product.on)
        .map(product => (
          <McpToolPicker
            key={product.key}
            title={`${title} ${product.title}`}
            heading={`${product.title} tools`}
            policy={tools.policy}
            declared={{ integrationId, list: toolsOf(tools, product), prefix: `${product.key}.` }}
          />
        ))}
    </>
  )
}
