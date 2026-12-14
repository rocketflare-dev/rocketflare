// The test kit's fixture app: a snapshot of the kit's `packages/shared/src/contracts.ts`. Do not edit: it is written from the kit's own file.
/**
 * This app's contracts: the closed job, agent, feature and realtime sets, as the kit's
 * `buildKitContracts` (`./kit/contracts.ts`) composes them from the app's unit tuple. Built once,
 * in `./units.ts` beside the tuple; this is the path the app's server imports it by, to hand it to
 * the kit as `kit.contracts`. The five composers publish their names from the same object.
 *
 * App-owned, like `units.ts`: a plugin's or a domain's contract module never imports it at run time
 * (it reads the plugin barrel, so that would close a cycle; `shared-imports.test.ts` checks it).
 */
export { contracts } from './units'
