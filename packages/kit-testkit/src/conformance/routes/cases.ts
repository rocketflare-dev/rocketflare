/**
 * Every case of the route conformance suites, by contract and case id, with what it guards: the
 * names an app writes into its own route conformance file to waive one case
 * (`RouteHost.waive`, `../waivers.ts`), and so public names, renamed only by the kit's
 * deprecation rule (an old name keeps working for a release: {@link ROUTE_CASE_ALIASES}).
 *
 * A case id is the leading token of its test's name (`M2 members.update-role: …`): the rule id
 * its suite's header lists (`M2 PROMISED: …`), with a letter when one rule has two tests (`U8`,
 * `U8b`). A case run over several routes (`G10 <route id>: …`) is one case. The generated sign-in
 * cases (`itRequiresSignIn`, `itRefusesApiKeys`) are `<route id>:sign-in` and
 * `<route id>:session-only`, and guard authentication.
 *
 * What a case guards decides whether an app may waive it:
 *
 * - `behaviour`: the answer's shape, status and the declared non-security errors. Waivable with a
 *   reason.
 * - `permission`: someone the matrix does not let act is refused (a member's 403, a disabled
 *   feature's 404, a run nobody else may see). Waivable only by naming the app's own test that
 *   proves the route's new rule instead (`{ reason, replacedBy }`).
 * - `authentication` and `tenant-isolation`: who is signed in, with which credential, in which
 *   organisation. Never waivable: the route keeps its behaviour.
 *
 * A case that asserts several things takes its strictest guard. Kept equal to the suites by
 * `packages/kit-testkit/tests/config/route-cases.test.ts`, which also writes `ROUTE-CASES.md`.
 */

/** What a case guards, strictest last. */
export type CaseGuard = 'behaviour' | 'permission' | 'authentication' | 'tenant-isolation'

const B = 'behaviour'
const P = 'permission'
const A = 'authentication'
const T = 'tenant-isolation'

/** Contract → case id → what it guards. */
export const ROUTE_CASES: Readonly<Record<string, Readonly<Record<string, CaseGuard>>>> = {
  'route:access': { Q1: B },
  'route:activity': { A1: B, A2: P },
  'route:admin': { X1: B, X2: B, X3: B, X4: B, X5: B, X6: B, X7: P },
  'route:agents': {
    G1: B,
    G2: P,
    G3: B,
    G4: B,
    G5: B,
    G6: B,
    G7: P,
    G9: B,
    G10: B,
    G11: B,
    G12: B,
    G13: B,
    G14: B,
    G15: P,
    G16: B,
    G17: B,
    G17b: B,
  },
  'route:ai': { A1: B, A2: P, A3: P, A4: P, A5: P, A6: P, A7: P },
  'route:auth': {
    U1: A,
    U2: A,
    U3: B,
    U4: T,
    U5: A,
    U6: B,
    U7: A,
    U8: A,
    U8b: A,
    U9: A,
    U10: A,
    U10b: B,
    U11: B,
    U13: A,
    U14: A,
  },
  'route:budgets': { G1: P, G2: P, G3: P },
  'route:chat': { C1: B, C2: B, C3: B, C4: B, C5: P, C6: B, C8: P, C9: B, C10: P, C11: P },
  'route:documents': {
    D1: B,
    D2: B,
    D3: B,
    D4: B,
    D6: B,
    D7: B,
    D8: B,
    D9: B,
    D10: P,
    D11: P,
    D12: B,
    D14: B,
  },
  'route:domain-grants': { R1: P, R2: P, R3: P, R4: P },
  'route:evals': { E1: B, E2: B, E3: P },
  'route:features': { F1: B },
  'route:feedback': { B1: B, B2: P, B3: P, B4: B, B5: B },
  'route:groups': { P1: P, P2: P, P3: B, P4: P, P5: P, P6: P, P7: P },
  'route:health': { H1: B },
  'route:home': { E1: B },
  'route:search': { S1: B },
  'route:invitations': { I1: B, I2: P, I3: P, I4: P, I5: P, I6: B, I7: B, I8: A },
  'route:keys': { K1: B, K2: P, K3: P },
  'route:knowledge': { N1: P, N2: B, N3: B, N5: B, N6: B, N7: B, N8: B, N9: B },
  'route:integrations': {
    N1: B,
    N2: P,
    N3: P,
    N4: P,
    N5: T,
    N6: P,
    N7: P,
    N8: P,
    N9: P,
    N10: P,
    N11: P,
    N12: P,
  },
  'route:mcp': { C1: P, C2: P, C3: P, C4: A },
  'route:me': { Y1: B, Y2: B, Y3: B },
  'route:members': { M1: B, M2: P, M3: P, M4: P },
  'route:notifications': { N1: B, N2: B, N3: B },
  'route:tenant': { O1: B, O2: P, O3: B, O4: P, O5: A, O6: P },
  'route:traces': { T1: P, T2: P },
  'route:uploads': { L1: B, L1b: B, L2: B, L3: B, L4: A },
}

/**
 * A case renamed or merged, by its old key (`'<contract> <old id>'`) → its new key: an app's
 * waiver under the old name keeps working, with a warning, for the release after the rename, and
 * the entry is removed in the one after that. Empty until a case is renamed.
 */
export const ROUTE_CASE_ALIASES: Readonly<Record<string, string>> = {}

/** The guard of a generated sign-in case id (`<route id>:sign-in`), or null for any other id. */
export function generatedRouteCase(id: string): CaseGuard | null {
  return /^[a-z][\w.-]*:(sign-in|session-only)$/.test(id) ? 'authentication' : null
}
