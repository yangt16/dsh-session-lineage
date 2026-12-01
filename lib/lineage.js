/**
 * Pure lineage inference over inherited event prefixes.
 *
 * DSH forks copy the parent's events verbatim (marked by `inheritedEventCount`
 * and a trailing `session/end-seed` with `data.inherited === true`), so a child
 * can be recognized by comparing its first N events with every candidate's.
 * This module owns the comparison only; reading sessions and caching belongs to
 * `trail.js`.
 *
 * @module dsh-session-lineage/lineage
 */

/** Upper bound of events kept in a prefix fingerprint. */
export const HASH_CAP = 8192

/** FNV-1a prime, applied per event over the canonical JSON text. */
const FNV_PRIME = 16777619
const FNV_OFFSET = 2166136261

/**
 * Canonical text of one raw event. Fork seeds keep `seq/time/data` identical,
 * so this projection is stable across the parent and every copy of its prefix.
 *
 * @param event - one session event.
 * @returns the comparable JSON text.
 */
export function canonicalEvent(event) {
  return JSON.stringify({
    type: event.type,
    seq: event.seq,
    time: event.time,
    data: event.data,
  })
}

/**
 * Extend one FNV-1a hash with UTF-16 code units.
 *
 * @param hash - previous 32-bit hash.
 * @param text - canonical event text.
 * @returns the next 32-bit hash.
 */
function fnv1a(hash, text) {
  let value = hash >>> 0
  for (let index = 0; index < text.length; index += 1) {
    value = Math.imul(value ^ text.charCodeAt(index), FNV_PRIME)
  }
  return value >>> 0
}

/**
 * Cumulative prefix fingerprints for one event log: `hashes[i]` identifies the
 * first `i + 1` events, so two logs share a prefix of length N exactly when
 * their `hashes[N - 1]` values match.
 *
 * @param events - raw event log (any iterable is not needed; it is a readonly array).
 * @param limit - maximum number of events to fingerprint.
 * @returns 32-bit hashes, one per fingerprinted event.
 */
export function prefixHashes(events, limit = HASH_CAP) {
  const size = Math.min(events.length, limit)
  const hashes = new Uint32Array(size)
  let hash = FNV_OFFSET
  for (let index = 0; index < size; index += 1) {
    hash = fnv1a(hash, canonicalEvent(events[index]))
    hashes[index] = hash
  }
  return hashes
}

/**
 * Continue a prefix fingerprint over more events, starting from the last
 * cached hash. A growing log only hashes its new events, while a fork cut
 * anywhere in the log still finds a covering candidate.
 *
 * @param hashes - existing prefix hashes.
 * @param events - raw event log.
 * @param limit - maximum number of events to fingerprint.
 * @returns a longer `Uint32Array`, or the input when nothing new needs hashing.
 */
export function extendPrefixHashes(hashes, events, limit = HASH_CAP) {
  const size = Math.min(events.length, limit)
  if (size <= hashes.length) return hashes
  const extended = new Uint32Array(size)
  extended.set(hashes)
  let hash = hashes.length === 0 ? FNV_OFFSET : hashes[hashes.length - 1]
  for (let index = hashes.length; index < size; index += 1) {
    hash = fnv1a(hash, canonicalEvent(events[index]))
    extended[index] = hash
  }
  return extended
}

/**
 * Whether one cached entry belongs to the sidebar tree at all. Native subagent
 * sessions are hidden by DSH's own sidebar and render their own lineage, so
 * they never take part in the inference here.
 *
 * @param entry - cached entry for one session.
 * @returns true for an ordinary (non-subagent) session.
 */
function isOrdinary(entry) {
  return entry.header.origin !== 'subagent'
}

/**
 * The parent a historical fork recorded in its own header.
 *
 * Current DSH forks omit `parentSession`; sessions created by older versions
 * may keep their source id there, and DSH's own sidebar never indents such
 * ordinary rows, so the header can be trusted once `origin` rules out a native
 * subagent child.
 *
 * @param entry - cached entry for one session.
 * @param visible - ids of the ordinary workspace members.
 * @param entries - cached entries keyed by session id.
 * @returns the durable parent id, or undefined when there is no usable one.
 */
function headerParentOf(entry, visible, entries) {
  if (!isOrdinary(entry)) return undefined
  if (entry.header.isSeeded !== true) return undefined
  const parentId = entry.header.parentSession
  if (typeof parentId !== 'string' || parentId === entry.header.id) return undefined
  if (!visible.has(parentId)) return undefined
  const parent = entries.get(parentId)
  if (parent === undefined || !isOrdinary(parent)) return undefined
  return parentId
}

/**
 * Whether one ordinary workspace member still needs its inherited prefix
 * compared: only seeded sessions whose whole inherited prefix fits the
 * fingerprint take part.
 *
 * @param entry - cached entry for one session.
 * @returns true when the prefix can identify a parent.
 */
function isInferableChild(entry) {
  if (!isOrdinary(entry)) return false
  if (entry.header.isSeeded !== true) return false
  const count = entry.n
  return Number.isSafeInteger(count) && count > 0 && count <= entry.hashes.length
}

/**
 * Whether `candidate` could be the parent of `child`: its own history must be
 * earlier (createdAt), shorter (`n < child.n`, which excludes sibling branches
 * that share the same inherited length) and long enough to cover the child's
 * prefix. Historical forks keep taking part: a `parentSession` header does not
 * stop them from being the source of a newer fork.
 *
 * @param candidate - cached entry for one workspace peer.
 * @param child - cached entry for the session being explained.
 * @returns true when the candidate's prefix can be compared.
 */
function isCandidate(candidate, child) {
  if (!isOrdinary(candidate)) return false
  if (!(candidate.header.createdAt < child.header.createdAt)) return false
  if (candidate.n >= child.n) return false
  if (candidate.hashes.length < child.n) return false
  return true
}

/**
 * Drop the edge of every node that sits on a cycle, so a corrupt or stale
 * header chain can never produce an endless walk in the client's display tree.
 * Prefix edges are acyclic by construction (`createdAt` order); header edges
 * are the only ones that can close a loop.
 *
 * @param parents - child id -> parent id, mutated in place.
 */
function breakCycles(parents) {
  const done = new Set()
  for (const start of parents.keys()) {
    if (done.has(start)) continue
    const path = []
    const visiting = new Set()
    let current = start
    while (current !== undefined && !done.has(current)) {
      if (visiting.has(current)) {
        parents.delete(current)
        break
      }
      visiting.add(current)
      path.push(current)
      current = parents.get(current)
    }
    for (const id of path) done.add(id)
  }
}

/**
 * Infer the parent of every workspace member.
 *
 * An ordinary seeded session with a usable `parentSession` header (a fork made
 * by an older DSH) uses it directly; every other seeded session compares its
 * inherited prefix against the workspace peers. Candidates are ranked by their
 * own inherited length (the nearest ancestor that still explains the prefix);
 * an exact tie stays unresolved, so the branch renders as a root instead of
 * guessing. Native subagent sessions never take part.
 *
 * @param ids - workspace session ids in display order.
 * @param entries - cached entries keyed by session id.
 * @returns parent id per session; absent ids render as roots.
 */
export function inferParents(ids, entries) {
  const parents = new Map()
  const visible = new Set()
  for (const id of ids) {
    const entry = entries.get(id)
    if (entry !== undefined && isOrdinary(entry)) visible.add(id)
  }
  for (const id of visible) {
    const child = entries.get(id)
    const parentId = headerParentOf(child, visible, entries)
    if (parentId !== undefined) {
      parents.set(id, parentId)
      continue
    }
    if (!isInferableChild(child)) continue
    let best
    let ambiguous = false
    for (const otherId of visible) {
      if (otherId === id) continue
      const candidate = entries.get(otherId)
      if (candidate === undefined || !isCandidate(candidate, child)) continue
      if (candidate.hashes[child.n - 1] !== child.hashes[child.n - 1]) continue
      if (best === undefined || candidate.n > best.n) {
        best = candidate
        ambiguous = false
      } else if (candidate.n === best.n) {
        ambiguous = true
      }
    }
    if (best !== undefined && !ambiguous) parents.set(id, best.header.id)
  }
  breakCycles(parents)
  return parents
}
