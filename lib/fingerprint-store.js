/**
 * On-disk fingerprint cache for the lineage host half.
 *
 * Prefix content is immutable after a session is created, so the cumulative
 * prefix hashes computed from a stored log never change. Persisting them turns
 * the first request after a DSH restart from "decode every cold session log"
 * into a file read. The cache is disposable: a missing or unreadable file is
 * simply rebuilt from the session logs.
 *
 * @module dsh-session-lineage/fingerprint-store
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const FORMAT = 'dsh-session-lineage-fingerprints'
const VERSION = 1
const MAX_BYTES = 4 * 1024 * 1024
const MAX_SESSIONS = 2000

/** Serialized writes: never interleave two cache saves. */
let writeChain = Promise.resolve()

/**
 * @param task - async file operation.
 * @returns the task's own result.
 */
function serialize(task) {
  const run = writeChain.then(task, task)
  writeChain = run.catch(() => {})
  return run
}

/**
 * Resolve the DSH home the rest of the harness uses.
 *
 * @returns absolute DSH home directory.
 */
function resolveDshHome() {
  const configured = String(process.env.DSH_HOME || '').trim()
  if (configured !== '') {
    if (configured === '~') return homedir()
    if (configured.startsWith('~/') || configured.startsWith('~\\')) {
      return join(homedir(), configured.slice(2))
    }
    return configured
  }
  return join(homedir(), '.dsh')
}

/** @returns fingerprint cache path. */
function cacheFile() {
  return join(resolveDshHome(), 'storages', 'session-lineage', 'fingerprints.json')
}

/**
 * Encode one cache entry for JSON storage (hashes as base64, 4 bytes each).
 *
 * @param entry - `{ header, n, eventCount, hashes }` as built by the trail.
 * @returns serializable record.
 */
export function encodeFingerprint(entry) {
  const bytes = Buffer.from(entry.hashes.buffer, entry.hashes.byteOffset, entry.hashes.byteLength)
  return {
    createdAt: Number(entry.header.createdAt),
    isSeeded: entry.header.isSeeded === true,
    origin: entry.header.origin ?? null,
    parentSession: entry.header.parentSession ?? null,
    n: entry.n,
    eventCount: entry.eventCount,
    hashes: bytes.toString('base64'),
  }
}

/**
 * Decode one stored record back into a cache entry.
 *
 * @param id - session id.
 * @param record - stored record.
 * @returns `{ header, n, eventCount, hashes }`.
 */
export function decodeFingerprint(id, record) {
  const raw = Buffer.from(String(record.hashes ?? ''), 'base64')
  const copy = new Uint8Array(raw.byteLength)
  copy.set(raw)
  return {
    header: {
      id,
      createdAt: Number(record.createdAt) || 0,
      isSeeded: record.isSeeded === true,
      ...(record.origin === null || record.origin === undefined ? {} : { origin: record.origin }),
      ...(record.parentSession === null || record.parentSession === undefined
        ? {}
        : { parentSession: record.parentSession }),
    },
    n: Number(record.n) || 0,
    eventCount: Number(record.eventCount) || 0,
    hashes: new Uint32Array(copy.buffer),
  }
}

/**
 * Read the cache; any failure yields an empty cache.
 *
 * @returns `Map<sessionId, entry>`.
 */
export async function readFingerprints() {
  const entries = new Map()
  try {
    const raw = await readFile(cacheFile(), 'utf8')
    if (Buffer.byteLength(raw, 'utf8') > MAX_BYTES) return entries
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return entries
    if (parsed.format !== FORMAT || parsed.version !== VERSION) return entries
    const sessions = parsed.sessions
    if (sessions === null || typeof sessions !== 'object') return entries
    for (const [id, record] of Object.entries(sessions)) {
      if (typeof id !== 'string' || id === '' || record === null || typeof record !== 'object') continue
      entries.set(id, decodeFingerprint(id, record))
      if (entries.size >= MAX_SESSIONS) break
    }
  } catch {
    // Missing or unreadable cache: rebuild from the logs.
  }
  return entries
}

/**
 * Persist the cache atomically.
 *
 * @param entries - `Map<sessionId, entry>`.
 * @returns whether the cache was written.
 */
export function writeFingerprints(entries) {
  return serialize(async () => {
    const sessions = {}
    let count = 0
    for (const [id, entry] of entries) {
      if (typeof id !== 'string' || id === '') continue
      sessions[id] = encodeFingerprint(entry)
      count += 1
      if (count >= MAX_SESSIONS) break
    }
    const body = JSON.stringify({
      format: FORMAT,
      version: VERSION,
      updatedAt: new Date().toISOString(),
      sessions,
    })
    if (Buffer.byteLength(body, 'utf8') > MAX_BYTES) return false
    try {
      await mkdir(dirname(cacheFile()), { recursive: true })
      const temporary = `${cacheFile()}.${process.pid}.${Date.now().toString(36)}.tmp`
      await writeFile(temporary, body, 'utf8')
      await rename(temporary, cacheFile())
      return true
    } catch {
      return false
    }
  })
}
