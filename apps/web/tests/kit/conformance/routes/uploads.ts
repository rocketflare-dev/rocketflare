/**
 * The direct upload's conformance suite (`route:uploads`, `@rocketflare/shared/routes/uploads`).
 *
 * - L1 PROMISED: `createUploadRoute` answers 201 with a URL to `PUT` the bytes to, which parses.
 * - L2 PROMISED: once the bytes are stored, `confirmUploadRoute` answers a status it lists with the
 *   target's JSON; an id the organisation has no pending upload with is its declared 404.
 * - L3 PROMISED: both refuse a request with no credentials.
 */
import { confirmUploadRoute, createUploadRoute } from '@rocketflare/shared/routes/uploads'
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

export const describeUploadsRoutes = conformance(
  'route:uploads',
  (host: RouteHost) => `route:uploads over ${host.name}`,
  host => {
    const org = once(() => host.organisation())
    const body = () => ({
      target: host.upload.target,
      name: host.upload.name,
      contentType: host.upload.contentType,
      size: new Blob([host.upload.text]).size,
    })

    it('L1 uploads.create: 201 with the URL to PUT to', async () => {
      const res = await callAs(host, createUploadRoute, (await org()).member, { body: body() })
      expect(res.status).toBe(201)
      await expectAnswer(host, createUploadRoute, res)
    })

    it('L2 uploads.confirm: the stored upload is confirmed; an unknown one is 404', async () => {
      const { member } = await org()
      const created = await callAs(host, createUploadRoute, member, { body: body() })
      const ticket = (await expectAnswer(host, createUploadRoute, created)) as {
        uploadId: string
        method: string
        url: string
        headers: Record<string, string>
      }
      const url = new URL(ticket.url)
      const put = await host.send({
        method: ticket.method,
        path: `${url.pathname}${url.search}`,
        headers: {
          ...ticket.headers,
          'Content-Length': String(new Blob([host.upload.text]).size),
        },
        raw: host.upload.text,
      })
      expect(put.status, await put.clone().text()).toBe(200)
      await expectAnswer(
        host,
        confirmUploadRoute,
        await callAs(host, confirmUploadRoute, member, { params: { id: ticket.uploadId } })
      )
      await expectRefusal(
        await callAs(host, confirmUploadRoute, member, { params: { id: NO_SUCH_ID } }),
        declared(confirmUploadRoute, 404)
      )
    })

    itRequiresSignIn(host, createUploadRoute, () => ({ body: body() }))
    itRequiresSignIn(host, confirmUploadRoute, () => ({ params: { id: NO_SUCH_ID } }))
  }
)
