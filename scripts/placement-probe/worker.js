/**
 * The placement probe (issue 389): does a `fetch` reached through the Worker's own service
 * binding run where placement puts it, when the caller is a queue consumer, a cron trigger or a
 * Workflow step? Each caller measures where it runs and how far `PROBE_URL` is, asks the same of
 * its own `fetch` handler through `SELF` and of a Durable Object in the `eu` jurisdiction, and
 * logs all three. The object also measures from its own alarm. README.md says how to run it.
 */
import { DurableObject, WorkflowEntrypoint } from 'cloudflare:workers'

const SAMPLES = 5

async function colo() {
  const response = await fetch('https://www.cloudflare.com/cdn-cgi/trace')
  const trace = await response.text()
  return /^colo=(.+)$/m.exec(trace)?.[1] ?? 'unknown'
}

async function roundTrips(url) {
  const times = []
  for (let sample = 0; sample < SAMPLES; sample++) {
    const started = Date.now()
    const response = await fetch(url, { method: 'HEAD' })
    await response.body?.cancel()
    times.push(Date.now() - started)
  }
  return times
}

async function measure(env, where) {
  if (!env.PROBE_URL) {
    throw new Error('placement probe: PROBE_URL is empty; set it in wrangler.toml and deploy again')
  }
  const ms = await roundTrips(env.PROBE_URL)
  return { where, colo: await colo(), minMs: Math.min(...ms), ms }
}

function euObject(env) {
  const namespace = env.PROBE_OBJECT.jurisdiction('eu')
  return namespace.get(namespace.idFromName('probe'))
}

async function compare(env, caller) {
  const own = await measure(env, caller)
  const response = await env.SELF.fetch('https://self/measure', {
    headers: { 'x-probe-caller': caller },
  })
  if (!response.ok) {
    throw new Error(`placement probe: SELF /measure answered ${response.status} for ${caller}`)
  }
  const viaEuObject = await euObject(env).measure(caller)
  const result = { probe: 'placement', caller, own, viaSelf: await response.json(), viaEuObject }
  console.log(JSON.stringify(result))
  return result
}

export class ProbeObject extends DurableObject {
  measure(caller) {
    return measure(this.env, `eu object from ${caller}`)
  }

  async scheduleAlarm() {
    await this.ctx.storage.setAlarm(Date.now() + 1000)
  }

  async alarm() {
    const own = await measure(this.env, 'eu object alarm')
    console.log(JSON.stringify({ probe: 'placement', caller: 'alarm', own }))
  }
}

export class ProbeWorkflow extends WorkflowEntrypoint {
  async run(_event, step) {
    await step.do('measure', () => compare(this.env, 'workflow-step'))
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url)
    if (pathname === '/measure') {
      const caller = request.headers.get('x-probe-caller') ?? 'external'
      return Response.json(await measure(env, `fetch from ${caller}`))
    }
    if (pathname === '/start') {
      await env.PROBE_QUEUE.send({ startedAt: Date.now() })
      await env.PROBE_WORKFLOW.create()
      await euObject(env).scheduleAlarm()
      return Response.json({
        started: ['queue', 'workflow-step', 'alarm'],
        external: await measure(env, 'fetch from external'),
      })
    }
    return new Response('not found', { status: 404 })
  },

  async queue(batch, env) {
    for (const message of batch.messages) {
      await compare(env, 'queue')
      message.ack()
    }
  },

  async scheduled(_controller, env) {
    await compare(env, 'scheduled')
  },
}
