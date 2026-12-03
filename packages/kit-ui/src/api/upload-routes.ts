/**
 * The direct upload's two route contracts, which `api.upload` loads on the first upload rather
 * than at start-up: the app's first page never uploads, so it carries neither.
 */
export { confirmUploadRoute, createUploadRoute } from '@rocketflare/kit-contracts/routes/uploads'
