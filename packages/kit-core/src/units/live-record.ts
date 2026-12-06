/**
 * A read-only record whose entries are read from `build` on every access, never at import: the
 * shape a registry derived from the unit list takes while it is still a module-level export, so a
 * module that exports one can be imported before the unit list is ready (the test kit's `testHost`). Every
 * read — a key, `in`, `Object.keys`, a spread — forwards to the record `build` returns; nothing may
 * write to it.
 */
export function liveRecord<T extends object>(build: () => T): T {
  return new Proxy({} as T, {
    get: (_target, key) => Reflect.get(build(), key),
    has: (_target, key) => Reflect.has(build(), key),
    ownKeys: () => Reflect.ownKeys(build()),
    getOwnPropertyDescriptor: (_target, key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(build(), key)
      // A proxy may only report an own property as configurable when its target has it.
      return descriptor && { ...descriptor, configurable: true }
    },
    set: () => false,
    deleteProperty: () => false,
    defineProperty: () => false,
  })
}

/**
 * A read-only array whose elements are read from `build` on every access, never at import: every
 * array read (iteration, spread, `length`, index access, the methods) forwards to the array
 * `build` returns: the test kit's `testHost` reads the app's units only once a test asks.
 */
export function liveList<T>(build: () => readonly T[]): readonly T[] {
  const real = () => build() as T[]
  return new Proxy([] as T[], {
    get(_target, key) {
      const list = real()
      const value = Reflect.get(list, key, list)
      return typeof value === 'function' ? value.bind(list) : value
    },
    has: (_target, key) => Reflect.has(real(), key),
    ownKeys: () => Reflect.ownKeys(real()),
    getOwnPropertyDescriptor: (_target, key) => Reflect.getOwnPropertyDescriptor(real(), key),
    set: () => false,
    deleteProperty: () => false,
    defineProperty: () => false,
  })
}

/**
 * A record built from `build` on its FIRST access, never at import, and the same object from then
 * on: the shape of a registry a test may write an entry into (and restore) while it stays a
 * module-level export. Reads and writes go to the built record.
 */
export function onceRecord<T extends object>(build: () => T): T {
  let built: T | undefined
  const real = () => {
    built ??= build()
    return built
  }
  return new Proxy({} as T, {
    get: (_target, key) => Reflect.get(real(), key),
    set: (_target, key, value) => Reflect.set(real(), key, value),
    has: (_target, key) => Reflect.has(real(), key),
    ownKeys: () => Reflect.ownKeys(real()),
    getOwnPropertyDescriptor: (_target, key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(real(), key)
      return descriptor && { ...descriptor, configurable: true }
    },
    deleteProperty: (_target, key) => Reflect.deleteProperty(real(), key),
    defineProperty: (_target, key, descriptor) => Reflect.defineProperty(real(), key, descriptor),
  })
}
