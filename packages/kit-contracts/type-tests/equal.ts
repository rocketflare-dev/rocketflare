/**
 * Compile-time assertions for the kit-contract type tests (`tsconfig.kit*.json`). Not vitest's
 * `expectTypeOf`: these programs compile the kit's generic contracts and nothing else, with no test
 * runner's types in scope.
 */

/** `true` only when `A` and `B` are the same type (not merely mutually assignable). */
export type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

/** Fails to compile unless its argument is `true`. */
export type Assert<T extends true> = T
