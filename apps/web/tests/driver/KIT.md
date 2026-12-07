# The driver conformance suite

Proves the driver seam (`packages/kit-core/src/db/README.md`): app code behaves the same under
`postgres` and `neon`. The suites live in the test kit (`@testkit/conformance/database`); a new
equivalence goes there. A test of your own driver code may sit here, under the same rules.

- **Each test states ONE equivalence** and passes **unchanged** under both drivers: the same
  input, the same expected value. Setup may pick what to dial per driver; an expectation may not.
- **A test that fails under one driver means the seam has a hole.** Fix
  `packages/kit-core/src/db/client.ts` (normalise it) or `tests/config/driver-results.test.ts`
  (ban the pattern). Never weaken the test to match one driver.
- **Probe a plain query and the same thing inside `db.transaction(…)`**: under `neon` they are two
  different clients (neon-http, then the WebSocket pool). Always through `openDatabase`, never the
  pool-only handle scripts and fixtures get.

Under `neon` by hand: `pnpm web test:db:up:neon && DATABASE_DRIVER=neon
NEON_LOCAL_PROXY=http://localhost:4433 pnpm web test:driver`.
