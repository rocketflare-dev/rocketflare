// The test kit's fixture app: a snapshot of the kit's `apps/web/src/api/response-headers.ts`. Do not edit: it is written from the kit's own file.
/**
 * Headers this app adds to every response the Worker answers (never a public site's, a WebSocket
 * upgrade or a static file: those go in a `_headers` file in `ui/public/`). A route's own value wins; a
 * name the kit owns is refused when the app is built. To ask search engines to stay away, set
 * `NO_INDEX = "true"` in the tomls instead.
 */
export const APP_RESPONSE_HEADERS: Readonly<Record<string, string>> = {}
