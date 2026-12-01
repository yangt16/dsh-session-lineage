/**
 * `dsh-session-lineage` host half.
 *
 * Exposes the inferred lineage of one workspace (and the small display-state
 * document used by the sidebar client) over the Host Connection's
 * authenticated `/api` Fetch routes.
 *
 * @module dsh-session-lineage
 */

import { LineageIndex } from './trail.js'
import { readState, writeState } from './state-store.js'

/** Stable Cordis plugin name. */
export const name = 'session-lineage'

/** Host services this plugin cannot work without. */
export const inject = ['connection', 'workspaceRegistry', 'sessionQuery', 'sessions']

const TREE_CHANNEL = '/api/session-lineage'
const STATE_CHANNEL = '/api/session-lineage.state'

/**
 * Write one JSON response without leaking request details.
 *
 * @param value - JSON-serializable payload.
 * @param status - HTTP status.
 * @returns the Fetch `Response`.
 */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

/**
 * Mount the host half.
 *
 * @param ctx - Cordis plugin context with the services listed in {@link inject}.
 */
export function apply(ctx) {
  const log = ctx.logger('session-lineage')
  const index = new LineageIndex(ctx, log)
  ctx.effect(() => () => index.dispose(), 'session-lineage: index')

  // Workspace lineage (R1.7): owner-only, authenticated by the Connection service.
  ctx.connection.fetch.register({
    path: TREE_CHANNEL,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const url = new URL(request.url)
        const workspaceId = url.searchParams.get('workspaceId') ?? ''
        const idsParam = url.searchParams.get('ids')
        const ids = idsParam === null || idsParam === '' ? undefined : idsParam.split(',')
        const debug = url.searchParams.get('debug') === '1'
        return json(await index.tree(workspaceId, { debug, ids }))
      } catch (error) {
        log.warn(error)
        return json({ workspaceId: null, sessions: [] })
      }
    },
  })

  // Display state (R1.8): manual sibling order and collapsed subtrees.
  ctx.connection.fetch.register({
    path: STATE_CHANNEL,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.method === 'GET') return json(await readState())
      try {
        const body = await request.json()
        return json(await writeState(body?.state ?? body))
      } catch (error) {
        log.warn(error)
        return json({ ok: false, error: 'could not save lineage state' }, 400)
      }
    },
  })
}
