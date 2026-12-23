/**
 * The unit checks an app's gate runs over its own domains and plugins (`packages/kit-testkit/checks/config/units.test.ts`,
 * docs/CONCEPTS.md §20): the boundary check from source (`readUnits`, `unitFindings`, the same
 * findings `pnpm plugin check` prints), the public-function inventory (`publicFunctionsJson`,
 * `UNIT_DOORS_FILE`), and the rules a unit's crons and public doors are held to
 * (`subHourlyCronProblem`, `declaresTenancy`, `publicUnitOf`, with `parseToml` to read the
 * tomls' triggers and `scheduledEntries` for the expression each unit's tasks run on). Re-exported here so the modules that hold them stay kit-internal.
 */
export { declaresTenancy, scheduledEntries } from '@rocketflare/kit-core/jobs/internal/scheduled'
export { publicUnitOf } from '@rocketflare/kit-core/org/internal/domain-settings'
export { subHourlyCronProblem } from '@rocketflare/kit-tools/plugins/internal/plugin-lib'
export {
  publicFunctionsJson,
  readUnits,
  UNIT_DOORS_FILE,
  unitFindings,
} from '@rocketflare/kit-tools/plugins/internal/units'
export { parseToml } from '@rocketflare/kit-tools/repository/internal/toml-lite'
