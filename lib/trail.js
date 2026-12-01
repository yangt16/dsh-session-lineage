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
import { HASH_CAP, extendPrefixHashes, inferParents, prefixHashes } from './lineage.js'

/** Cold-session reads per request; keeps the decoder and memory bounded. */
const READ_CONCURRENCY = 4

/** Sessions re-read in one request when a cached fingerprint turns out stale. */
const STALE_REFRESH_LIMIT = 8

/** Virtual workspace key for DSH's ungrouped (loose) session bucket. */
export const UNGROUPED_WORKSPACE_ID = 'ungrouped'

/** Loose session ids one ungrouped request may carry. */
const MAX_UNGROUPED_MEMBERS = 200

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
   * Session ids of one tree source: a workspace's members, or the loose
   * sessions the sidebar's ungrouped bucket currently renders.
   *
   * @param workspaceId - DSH workspace id or {@link UNGROUPED_WORKSPACE_ID}.
   * @param requested - loose session ids supplied with the request.
   * @returns member ids, or null for an unknown workspace.
   */
  #members(workspaceId, requested) {
    if (workspaceId === UNGROUPED_WORKSPACE_ID) {
      const unique = [...new Set(Array.isArray(requested) ? requested : [])]
      return unique
        .filter((id) => typeof id === 'string' && id !== '')
        .slice(0, MAX_UNGROUPED_MEMBERS)
    }
    const workspace = this.#ctx.workspaceRegistry.get(workspaceId)
    return workspace === undefined ? null : [...new Set(workspace.sessionIds)]
  }

  /**
   * Build the lineage of one workspace, or of the ungrouped bucket when
   * `workspaceId` is {@link UNGROUPED_WORKSPACE_ID} (its members are the loose
   * session ids the caller renders).
   *
   * @param workspaceId - DSH workspace id or {@link UNGROUPED_WORKSPACE_ID}.
   * @param options - `debug` adds per-session inference inputs to the response;
   *   `ids` selects the loose sessions of the ungrouped bucket.
   * @returns `{ workspaceId, generatedAt, sessions }`; unknown workspaces are empty.
   */
  async tree(workspaceId, { debug = false, ids: requested } = {}) {
    const ids = this.#members(workspaceId, requested)
    if (ids === null) {
      return { workspaceId, generatedAt: Date.now(), sessions: [] }
    }
    await this.#loadPersisted()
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
      // What a fork needs is coverage of its cut point, not a large event count
      // on disk: a truncated fingerprint (older live read) must be rebuilt even
      // when the cached event count already reaches the child.
      if (entry.hashes.length >= maxChildN) continue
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
      if (
        cached !== undefined
        && cached.header.isSeeded === live.header.isSeeded
        && cached.header.createdAt === live.header.createdAt
        && cached.n === Number(live.inheritedEventCount)
      ) {
        // The log keeps growing and a fork may be cut anywhere in it, so the
        // fingerprint must cover every event (up to the cap), not only the
        // prefix it was first built with.
        const target = Math.min(count, HASH_CAP)
        if (cached.hashes.length < target) {
          cached.hashes = extendPrefixHashes(cached.hashes, live.snapshotEvents())
          this.#dirty = true
        }
        cached.eventCount = count
        return cached
      }
      const entry = this.#build(live.header, live.inheritedEventCount, live.snapshotEvents())
      this.#store(id, entry)
      return entry
    }
    if (cached !== undefined) {
      const target = Math.min(cached.eventCount, HASH_CAP)
      if (cached.hashes.length >= target) return cached
      // Older live reads could persist a fingerprint shorter than the log;
      // rebuild it instead of trusting the truncated prefix.
    }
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
