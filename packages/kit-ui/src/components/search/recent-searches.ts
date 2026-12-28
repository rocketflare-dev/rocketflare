/**
 * What a person last searched for, in this browser only and per organisation and person: another
 * organisation's words are never offered here. Pure over `localStorage`; a browser that keeps none
 * offers none.
 */
const MAX = 5

const keyOf = (tenantId: string, userId: string) => `search:recent:${tenantId}:${userId}`

export function readRecentSearches(tenantId: string, userId: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(keyOf(tenantId, userId)) ?? '[]')
    return Array.isArray(stored)
      ? stored.filter((v): v is string => typeof v === 'string').slice(0, MAX)
      : []
  } catch {
    return []
  }
}

export function rememberSearch(tenantId: string, userId: string, query: string): void {
  const words = query.trim()
  if (!words) return
  const others = readRecentSearches(tenantId, userId).filter(
    q => q.toLowerCase() !== words.toLowerCase()
  )
  try {
    localStorage.setItem(keyOf(tenantId, userId), JSON.stringify([words, ...others].slice(0, MAX)))
  } catch {
    // Storage is full or off: nothing to remember.
  }
}
