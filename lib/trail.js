/**
 * Workspace member reading and prefix-fingerprint cache for the host half.
 *
 * Every session is read once: live sessions through `ctx.sessions`, cold ones
 * through `ctx.sessionQuery.observeSession` (the only supported cold read; it
 * decodes the whole stored log, so the fingerprint cache is what keeps later
 * requests cheap). Prefix content and inheritance length never change after a
 * session is created, so the cache key is the session id alone.
 *
 * @module dsh-session-lineage/trail
 */

import { HASH_CAP, inferParents, prefixHashes } from './lineage.js'

/** Cold-session reads per request; keeps the decoder and memory bounded. */
const READ_CONCURRENCY = 4

/**
 * Fingerprint cache and tree source for one workspace request.
 */
export class LineageIndex {
  #ctx
  #log
  #entries = new Map()

  /**
   * @param ctx - plugin context carrying `workspaceRegistry`, `sessions`, `sessionQuery`.
   * @param log - logger used for degradations (never throws at callers).
   */
  constructor(ctx, log) {
    this.#ctx = ctx
    this.#log = log
  }

  /** Drop every cached fingerprint. */
  dispose() {
    this.#entries.clear()
  }

  /**
   * Build the lineage of one workspace.
   *
   * @param workspaceId - DSH workspace id.
   * @param options - `debug` adds per-session inference inputs to the response.
   * @returns `{ workspaceId, generatedAt, sessions }`; unknown workspaces are empty.
   */
  async tree(workspaceId, { debug = false } = {}) {
    const workspace = this.#ctx.workspaceRegistry.get(workspaceId)
    if (workspace === undefined) {
      return { workspaceId, generatedAt: Date.now(), sessions: [] }
    }
    const ids = [...new Set(workspace.sessionIds)]
    for (let offset = 0; offset < ids.length; offset += READ_CONCURRENCY) {
      await Promise.all(ids.slice(offset, offset + READ_CONCURRENCY).map(async (id) => {
        try {
          await this.#ensure(id)
        } catch (error) {
          this.#log.warn(`session ${id}: lineage read failed: ${String(error)}`)
        }
      }))
    }
    const entries = new Map()
    for (const id of ids) {
      const entry = this.#entries.get(id)
      if (entry !== undefined) entries.set(id, entry)
    }
    const parents = inferParents(ids, entries)
    const sessions = []
    for (const id of ids) {
      const entry = entries.get(id)
      if (entry === undefined) continue
      const item = { id, parentId: parents.get(id) ?? null, createdAt: entry.header.createdAt }
      if (debug) {
        item.n = entry.n
        item.eventCount = entry.eventCount
        item.isSeeded = entry.header.isSeeded === true
        item.origin = entry.header.origin ?? null
      }
      sessions.push(item)
    }
    return { workspaceId, generatedAt: Date.now(), sessions }
  }

  /**
   * Ensure one session entry exists and is current.
   *
   * @param id - session id.
   * @returns the cached entry (also stored on the index).
   */
  async #ensure(id) {
    const live = this.#ctx.sessions.get(id)
    const cached = this.#entries.get(id)
    if (live !== undefined) {
      const count = Number(live.seq)
      if (cached !== undefined && cached.eventCount === count) return cached
      // Prefix content is immutable after a session is created: when only the
      // event count moved on, keep the cached fingerprint instead of hashing
      // the (possibly long) log again on every read.
      if (
        cached !== undefined
        && cached.header.isSeeded === live.header.isSeeded
        && cached.header.createdAt === live.header.createdAt
        && cached.n === Number(live.inheritedEventCount)
      ) {
        cached.eventCount = count
        return cached
      }
      const entry = this.#build(live.header, live.inheritedEventCount, live.snapshotEvents())
      this.#entries.set(id, entry)
      return entry
    }
    if (cached !== undefined) return cached
    const observation = await this.#ctx.sessionQuery.observeSession(id, { projectionMode: 'none' })
    try {
      const entry = this.#build(observation.header, observation.inheritedEventCount, observation.events)
      this.#entries.set(id, entry)
      return entry
    } finally {
      observation[Symbol.dispose]?.()
    }
  }

  /**
   * Fingerprint one loaded log and keep only what inference needs.
   *
   * @param header - session header from `sessions` or `sessionQuery`.
   * @param inheritedEventCount - inherited prefix length N.
   * @param events - raw event log.
   * @returns cache entry.
   */
  #build(header, inheritedEventCount, events) {
    const n = Number(inheritedEventCount)
    const hashes = prefixHashes(events, HASH_CAP)
    if (header.isSeeded === true && n > 0 && events[n]?.type !== 'session/end-seed') {
      this.#log.warn(`session ${header.id}: inherited marker missing at ${n}`)
    }
    return { header, n, eventCount: events.length, hashes }
  }
}
