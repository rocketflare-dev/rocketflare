/**
 * The server half's MOUNT (`plugin.json` `scaffold.mounts.server`): the one file through which the
 * plugin's engine (`../index.ts`, the `ServerPlugin`) reaches its routes. The routes are scaffold —
 * the example an app rewrites — and the engine names none of them but here, so the boundary
 * between the two is one import wide.
 */
export { exampleFeaturePublicRouter } from './public'
export { exampleFeatureRouter } from './routes'
