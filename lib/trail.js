/**
 * Workspace member reading and prefix-fingerprint cache for the host half.
 *
 * Every session is read once: live sessions through `ctx.sessions`, cold ones
 * through `ctx.sessionQuery.observeSession` (the only supported cold read; it
 * decodes the whole stored log, so the fingerprint cache is what keeps later
 * requests cheap). Prefix content and inheritance length never change after a
 * session is created, so the cache key is the session id alone. Fingerprints are
 * also persisted to `$DSH_HOME/storages/session-lineage/fingerprints.json` so a
 * DSH restart does not have to decode every cold log again.
 *
 * @module dsh-session-lineage/trail
 */

import { readFingerprints, writeFingerprints } from './fingerprint-store.js'
import { HASH_CAP, inferParents, prefixHashes } from './lineage.js'

/** Cold-session reads per request; keeps the decoder and memory bounded. */
const READ_CONCURRENCY = 4

/** Sessions re-read in one request when a cached fingerprint turns out stale. */
const STALE_REFRESH_LIMIT = 8

/** Debounce before the persisted fingerprint cache is rewritten. */
const PERSIST_DEBOUNCE_MS = 2000

/**
 * Fingerprint cache and tree source for one workspace request.
 */
export class LineageIndex {
  #ctx
  #log
  #entries = new Map()
  #fromDisk = new Set()
  #loadedFromDisk = false
  #dirty = false
  #persistTimer = 0

  /**
   * @param ctx - plugin context carrying `workspaceRegistry`, `sessions`, `sessionQuery`.
   * @param log - logger used for degradations (never throws at callers).
   */
  constructor(ctx, log) {
    this.#ctx = ctx
    this.#log = log
  }

  /** Drop every cached fingerprint and flush a pending cache write. */
  dispose() {
    if (this.#persistTimer !== 0) {
      clearTimeout(this.#persistTimer)
      this.#persistTimer = 0
    }
    if (this.#dirty) {
      this.#dirty = false
      void writeFingerprints(this.#entries)
    }
    this.#entries.clear()
    this.#fromDisk.clear()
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
    await this.#loadPersisted()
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
    await this.#refreshStale(entries)
    // Native subagent sessions are rendered (and hidden) by DSH itself; they are
    // not sidebar rows, so they must not take a slot or a display number.
    const visible = ids.filter((id) => {
      const entry = entries.get(id)
      return entry !== undefined && entry.header.origin !== 'subagent'
    })
    const parents = inferParents(visible, entries)
    const sessions = []
    for (const id of visible) {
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
    this.#schedulePersist()
    return { workspaceId, generatedAt: Date.now(), sessions }
  }

  /**
   * Read the persisted fingerprint cache once, keeping whatever is not already
   * in memory from this process.
   */
  async #loadPersisted() {
    if (this.#loadedFromDisk) return
    this.#loadedFromDisk = true
    const cached = await readFingerprints()
    for (const [id, entry] of cached) {
      if (this.#entries.has(id)) continue
      this.#entries.set(id, entry)
      this.#fromDisk.add(id)
    }
  }

  /**
   * A cached fingerprint only records the session as it was when it was cached.
   * A fork created later copies more events than that, so any cached candidate
   * that could cover a child's longer prefix is re-read once.
   *
   * @param entries - entries collected for this request (updated in place).
   */
  async #refreshStale(entries) {
    let maxChildN = 0
    for (const entry of entries.values()) {
      if (entry.header.origin === 'subagent') continue
      if (entry.header.isSeeded !== true) continue
      if (!Number.isSafeInteger(entry.n) || entry.n <= 0) continue
      if (entry.n > maxChildN) maxChildN = entry.n
    }
    if (maxChildN <= 0) return
    const stale = []
    for (const [id, entry] of entries) {
      if (!this.#fromDisk.has(id)) continue
      if (entry.header.origin === 'subagent') continue
      if (entry.eventCount >= maxChildN || entry.n >= maxChildN) continue
      stale.push(id)
      if (stale.length >= STALE_REFRESH_LIMIT) break
    }
    for (const id of stale) {
      try {
        const entry = await this.#reload(id)
        if (entry !== undefined) entries.set(id, entry)
      } catch (error) {
        this.#log.warn(`session ${id}: fingerprint refresh failed: ${String(error)}`)
      }
    }
  }

  /**
   * Re-read one session from its live state or stored log.
   *
   * @param id - session id.
   * @returns the fresh entry.
   */
  async #reload(id) {
    this.#fromDisk.delete(id)
    this.#entries.delete(id)
    const entry = await this.#ensure(id)
    return entry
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
      this.#store(id, entry)
      return entry
    }
    if (cached !== undefined) return cached
    const observation = await this.#ctx.sessionQuery.observeSession(id, { projectionMode: 'none' })
    try {
      const entry = this.#build(observation.header, observation.inheritedEventCount, observation.events)
      this.#store(id, entry)
      return entry
    } finally {
      observation[Symbol.dispose]?.()
    }
  }

  /**
   * Keep one freshly built entry and mark the persisted cache dirty.
   *
   * @param id - session id.
   * @param entry - fresh entry.
   */
  #store(id, entry) {
    this.#entries.set(id, entry)
    this.#fromDisk.delete(id)
    this.#dirty = true
  }

  /**
   * Schedule one debounced cache write.
   */
  #schedulePersist() {
    if (this.#persistTimer !== 0 || !this.#dirty) return
    this.#persistTimer = setTimeout(() => {
      this.#persistTimer = 0
      if (!this.#dirty) return
      this.#dirty = false
      void writeFingerprints(this.#entries)
    }, PERSIST_DEBOUNCE_MS)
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
