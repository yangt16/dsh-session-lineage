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
 * Whether one workspace member can be a child in the inference at all: only
 * user forks with an inherited prefix take part, and native subagent lineage is
 * left to DSH's own client.
 *
 * @param entry - cached entry for one session.
 * @returns true when the session's parent is inferred here.
 */
function isInferableChild(entry) {
  if (entry.header.isSeeded !== true) return false
  if (entry.header.parentSession !== undefined) return false
  if (entry.header.origin === 'subagent') return false
  const count = entry.n
  return Number.isSafeInteger(count) && count > 0 && count <= entry.hashes.length
}

/**
 * Whether `candidate` could be the parent of `child`: its own history must be
 * earlier (createdAt), shorter (`n < child.n`, which excludes sibling branches
 * that share the same inherited length) and long enough to cover the child's
 * prefix.
 *
 * @param candidate - cached entry for one workspace peer.
 * @param child - cached entry for the session being explained.
 * @returns true when the candidate's prefix can be compared.
 */
function isCandidate(candidate, child) {
  if (candidate.header.origin === 'subagent') return false
  if (candidate.header.parentSession !== undefined) return false
  if (!(candidate.header.createdAt < child.header.createdAt)) return false
  if (candidate.n >= child.n) return false
  if (candidate.hashes.length < child.n) return false
  return true
}

/**
 * Infer the parent of every inferable workspace member.
 *
 * Candidates are ranked by their own inherited length (the nearest ancestor
 * that still explains the prefix); an exact tie stays unresolved, so the branch
 * renders as a root instead of guessing.
 *
 * @param ids - workspace session ids in display order.
 * @param entries - cached entries keyed by session id.
 * @returns parent id per session; absent ids render as roots.
 */
export function inferParents(ids, entries) {
  const parents = new Map()
  for (const id of ids) {
    const child = entries.get(id)
    if (child === undefined || !isInferableChild(child)) continue
    let best
    let ambiguous = false
    for (const otherId of ids) {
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
  return parents
}
