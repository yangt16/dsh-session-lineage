/**
 * Durable display state for the sidebar lineage: manual sibling order,
 * collapsed subtrees and sessions detached from their parent in the display
 * tree. One small JSON document under the DSH home; writes are serialized,
 * rotated to `.bak`, and replaced atomically.
 *
 * @module dsh-session-lineage/state-store
 */

import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const FORMAT = 'dsh-session-lineage'
const STATE_VERSION = 1
const MAX_STATE_BYTES = 256 * 1024
const MAX_ORDER_ENTRIES = 20000

/** Serialized file operations: two tabs must never interleave writes. */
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

/** @returns state document path. */
function stateFile() {
  return join(resolveDshHome(), 'storages', 'session-lineage', 'state.json')
}

/** @returns rotated previous state document path. */
function backupFile() {
  return stateFile() + '.bak'
}

/** @returns a fresh empty state document. */
export function emptyState() {
  return { version: STATE_VERSION, order: {}, collapsed: [], detached: [], display: { numbers: true } }
}

/**
 * Validate and normalize a state document. Unknown or malformed parts are
 * dropped instead of failing the whole save: this is display-only data.
 *
 * @param input - candidate document.
 * @returns normalized `{ version, order, collapsed, detached, display }`.
 */
export function normalizeState(input) {
  const source = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const order = {}
  let entries = 0
  const rawOrder = source.order
  if (rawOrder !== null && typeof rawOrder === 'object' && !Array.isArray(rawOrder)) {
    for (const [parentId, childIds] of Object.entries(rawOrder)) {
      if (parentId === '' || !Array.isArray(childIds)) continue
      const ids = childIds.filter((id) => typeof id === 'string' && id !== '')
      if (ids.length === 0) continue
      entries += ids.length
      if (entries > MAX_ORDER_ENTRIES) break
      order[parentId] = ids
    }
  }
  const collapsed = []
  const seen = new Set()
  if (Array.isArray(source.collapsed)) {
    for (const id of source.collapsed) {
      if (typeof id !== 'string' || id === '' || seen.has(id)) continue
      seen.add(id)
      collapsed.push(id)
    }
  }
  const detached = []
  const detachedSeen = new Set()
  if (Array.isArray(source.detached)) {
    for (const id of source.detached) {
      if (typeof id !== 'string' || id === '' || detachedSeen.has(id)) continue
      detachedSeen.add(id)
      detached.push(id)
    }
  }
  return {
    version: STATE_VERSION,
    order,
    collapsed,
    detached,
    display: { numbers: source.display?.numbers !== false },
  }
}

/**
 * Read one stored document.
 *
 * @param file - document path.
 * @returns normalized state, or `undefined` when absent or unusable.
 */
async function readDocument(file) {
  try {
    const raw = await readFile(file, 'utf8')
    if (Buffer.byteLength(raw, 'utf8') > MAX_STATE_BYTES) return undefined
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object') return undefined
    if (parsed.format !== FORMAT || parsed.version !== STATE_VERSION) return undefined
    return normalizeState(parsed.state)
  } catch {
    return undefined
  }
}

/**
 * Read the current display state, falling back to the rotated backup and then
 * to an empty document.
 *
 * @returns normalized state document.
 */
export function readState() {
  return serialize(async () => {
    const primary = await readDocument(stateFile())
    if (primary !== undefined) return primary
    const backup = await readDocument(backupFile())
    if (backup !== undefined) return backup
    return emptyState()
  })
}

/**
 * Persist a state document (serialized, atomic, `.bak`-rotated).
 *
 * @param input - candidate document.
 * @returns the normalized state that was written.
 */
export function writeState(input) {
  return serialize(async () => {
    const state = normalizeState(input)
    const file = stateFile()
    const body = JSON.stringify({
      format: FORMAT,
      version: STATE_VERSION,
      updatedAt: new Date().toISOString(),
      state,
    }, null, 2)
    if (Buffer.byteLength(body, 'utf8') > MAX_STATE_BYTES) {
      throw new Error('session-lineage state is too large to save')
    }
    await mkdir(dirname(file), { recursive: true })
    try {
      const previous = await readFile(file, 'utf8')
      if (Buffer.byteLength(previous, 'utf8') <= MAX_STATE_BYTES) {
        await copyFile(file, backupFile())
      }
    } catch {
      // No readable previous document; the backup is simply not rotated.
    }
    const temporary = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`
    await writeFile(temporary, body, 'utf8')
    await rename(temporary, file)
    return state
  })
}
