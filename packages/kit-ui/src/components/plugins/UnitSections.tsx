/**
 * A named slot on a unit's page that other units fill with sections (`UiPlugin.sections`): the
 * host writes `<UnitSections slot="<its id>.<name>" recordType=… recordId=… />` where the
 * sections go, and never learns who fills it. Each section is isolated like a `lazy()` Home card
 * (`PluginHomeCards`): its own `Suspense` and error boundary, so a slow or broken one renders
 * nothing and the page stands. An empty slot (nobody fills it, or every guard fails) renders
 * nothing at all, so a host page looks the same with no contributor.
 *
 * The host passes the minimal props (`UnitSectionProps`: the slot and the record's type and id),
 * never the record: a section reads what it needs through the host's public door, along the
 * `dependsOn` edge the boundary check enforces.
 */
import { Suspense } from 'react'
import { useNavGuard } from '../../hooks/useNavGuard'
import { useKitUi } from '../../kit-ui'
import { ErrorBoundary } from '../shell/ErrorBoundary'
import type { SectionsUnit, UnitSection, UnitSectionProps } from './plugin-slots'

interface PlacedSection extends UnitSection {
  unitId: string
  key: string
}

/** Every unit's sections for `slot`, in a deterministic order: `order`, unit id, section id. Pure. */
export function unitSectionsFor(units: readonly SectionsUnit[], slot: string): PlacedSection[] {
  return units
    .flatMap(u =>
      (u.sections ?? [])
        .filter(s => s.slot === slot)
        .map(s => ({ ...s, unitId: u.shared.id, key: `${u.shared.id}:${s.id}` }))
    )
    .sort(
      (a, b) =>
        (a.order ?? 0) - (b.order ?? 0) ||
        a.unitId.localeCompare(b.unitId) ||
        a.id.localeCompare(b.id)
    )
}

export interface UnitSectionsProps extends UnitSectionProps {
  /** Classes for the wrapper, rendered only when some section is there. */
  className?: string
}

/** The slot: every section the mounted units put in it, each behind its guard and boundary. */
export function UnitSections({ slot, recordType, recordId, className }: UnitSectionsProps) {
  const canAccess = useNavGuard()
  const sections = unitSectionsFor(useKitUi().units, slot).filter(s => canAccess(s.guard))
  if (sections.length === 0) return null
  return (
    <div className={className ?? 'space-y-4'} data-unit-slot={slot}>
      {sections.map(section => (
        <ErrorBoundary
          key={section.key}
          fallback={() => null}
          onError={(error, info) =>
            console.error(
              `[unit section] ${section.key} in ${slot} failed`,
              error,
              info.componentStack
            )
          }
        >
          <Suspense fallback={null}>
            <section.Component slot={slot} recordType={recordType} recordId={recordId} />
          </Suspense>
        </ErrorBoundary>
      ))}
    </div>
  )
}
