/**
 * Headers this app adds to every response the Worker answers (never a public site's, a WebSocket
 * upgrade or a static file: those go in a `_headers` file in `ui/public/`). A route's own value wins; a
 * name the kit owns is refused when the app is built. To ask search engines to stay away, set
 * `NO_INDEX = "true"` in the tomls instead.
 */
export const APP_RESPONSE_HEADERS: Readonly<Record<string, string>> = {}
