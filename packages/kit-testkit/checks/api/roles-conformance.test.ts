/**
 * The roles contract over the app's matrix and units (`../../src/conformance/roles.ts`), a kit
 * check: what must hold whatever cells the app chose. An app that narrows a role, turns a property
 * off or adds a role runs this unchanged; a failure names the invariant its matrix (or the kit's
 * compile) breaks. The suite's own proof, over four different matrices, is the test kit's
 * (`packages/kit-testkit/tests/api/roles-conformance-matrices.test.ts`).
 */
import { describeRoles } from '../../src/conformance/roles'
import { rolesImplementation } from '../../src/conformance/roles-host'

describeRoles(rolesImplementation('this app'))
