/** What a request's log line says of it. */

/**
 * The path as it goes into a log line: the token in `/api/invite/:token` is a credential until the
 * invitation is accepted, so it never reaches the logs.
 */
export function requestLogPath(path: string): string {
  return path.replace(/^\/api\/invite\/[^/]+/, '/api/invite/[redacted]')
}

/** The host, because one Worker answers several: the app's and each public site's. */
export function requestLogBindings(method: string, url: string, path: string) {
  return { req: { method, host: new URL(url).host, url: requestLogPath(path) } }
}
