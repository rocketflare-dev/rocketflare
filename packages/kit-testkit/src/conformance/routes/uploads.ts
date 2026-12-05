/**
 * The direct upload's conformance suite (`route:uploads`, `@rocketflare/kit-contracts/routes/uploads`).
 *
 * - L1 PROMISED: `createUploadRoute` answers 201 with a URL to `PUT` the bytes to, which parses; an
 *   unknown target is its declared 400 and a size over the target's limit its declared 413.
 * - L2 PROMISED: once the bytes are stored, `confirmUploadRoute` answers a status it lists with the
 *   target's JSON; an id the organisation has no pending upload with is its declared 404.
 * - L3 PROMISED: confirming before any byte is stored is its declared 400 `upload_missing`.
 * - L4 PROMISED: where the ticket's URL is the Worker's own (`uploadContentRoute`: no object storage
 *   key pair), the `PUT` with the ticket's headers answers a status it lists, and a token that is
 *   not the upload's is its declared 403. A presigned URL on another origin is the store's.
 * - L5 PROMISED: the signed-in routes refuse a request with no credentials.
 */
import {
  confirmUploadRoute,
  createUploadRoute,
  uploadContentRoute,
} from '@rocketflare/kit-contracts/routes/uploads'
import { KIT_UNIT_IDS } from '@rocketflare/kit-core/units/units'
import { expect, it } from 'vitest'
import { conformance } from '../index'
import {
  callAs,
  declared,
  expectAnswer,
  expectRefusal,
  itRequiresSignIn,
  NO_SUCH_ID,
  once,
  type RouteHost,
} from './host'

interface Ticket {
  uploadId: string
  method: string
  url: string
  headers: Record<string, string>
}

/** The Worker's own upload path, or null for a URL elsewhere. */
const OWN_PATH = new RegExp(`^${uploadContentRoute.path.replace(':id', '[^/]+')}$`)

export const describeUploadsRoutes = conformance(
  'route:uploads',
  (host: RouteHost) => `route:uploads over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const size = () => new Blob([host.upload.text]).size
    const body = () => ({
      target: host.upload.target,
      name: host.upload.name,
      contentType: host.upload.contentType,
      size: size(),
    })

    async function ticket(): Promise<Ticket> {
      const res = await callAs(host, createUploadRoute, (await org()).member, { body: body() })
      return (await expectAnswer(host, createUploadRoute, res)) as Ticket
    }

    function put(t: Ticket, search = new URL(t.url).search) {
      const url = new URL(t.url)
      return host.send({
        method: t.method,
        path: `${url.pathname}${search}`,
        headers: { ...t.headers, 'Content-Length': String(size()) },
        raw: host.upload.text,
      })
    }

    it('L1 uploads.create: 201 with the URL to PUT to', async () => {
      const res = await callAs(host, createUploadRoute, (await org()).member, { body: body() })
      expect(res.status).toBe(201)
      await expectAnswer(host, createUploadRoute, res)
    })

    it('L1b uploads.create: an unknown target is 400; a size over the limit is 413', async () => {
      const { member } = await org()
      await expectRefusal(
        await callAs(host, createUploadRoute, member, {
          body: { ...body(), target: 'no-such-target' },
        }),
        declared(createUploadRoute, 400)
      )
      await expectRefusal(
        await callAs(host, createUploadRoute, member, {
          body: { ...body(), size: 10 * 1024 * 1024 * 1024 },
        }),
        declared(createUploadRoute, 413)
      )
    })

    it('L2 uploads.confirm: the stored upload is confirmed; an unknown one is 404', async () => {
      const { member } = await org()
      const t = await ticket()
      const stored = await put(t)
      expect(stored.ok, await stored.clone().text()).toBe(true)
      await expectAnswer(
        host,
        confirmUploadRoute,
        await callAs(host, confirmUploadRoute, member, { params: { id: t.uploadId } })
      )
      await expectRefusal(
        await callAs(host, confirmUploadRoute, member, { params: { id: NO_SUCH_ID } }),
        declared(confirmUploadRoute, 404)
      )
    })

    it('L3 uploads.confirm: nothing stored yet is 400 upload_missing', async () => {
      const t = await ticket()
      const res = await callAs(host, confirmUploadRoute, (await org()).member, {
        params: { id: t.uploadId },
      })
      await expectRefusal(res, declared(confirmUploadRoute, 400, 'upload_missing'))
    })

    it('L4 uploads.content: the Worker’s own URL stores the bytes; a wrong token is 403', async () => {
      const t = await ticket()
      if (!OWN_PATH.test(new URL(t.url).pathname)) return
      expect(t.method).toBe(uploadContentRoute.method)
      await expectRefusal(
        await put(t, '?token=not-the-upload-token'),
        declared(uploadContentRoute, 403)
      )
      await expectAnswer(host, uploadContentRoute, await put(t))
    })

    itRequiresSignIn(host, createUploadRoute, () => ({ body: body() }))
    itRequiresSignIn(host, confirmUploadRoute, () => ({ params: { id: NO_SUCH_ID } }))
  },
  { unit: KIT_UNIT_IDS.core }
)
