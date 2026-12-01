import assert from 'node:assert/strict'
import test from 'node:test'

import { extendPrefixHashes, HASH_CAP, inferParents, prefixHashes } from '../lib/lineage.js'
import { emptyState, normalizeState } from '../lib/state-store.js'

/**
 * One synthetic raw event.
 *
 * @param type - event type.
 * @param seq - event sequence number.
 * @param data - event payload.
 * @returns session event.
 */
function event(type, seq, data = {}) {
  return { type, seq, time: 1_000_000 + seq, data }
}

/**
 * One synthetic root log: plain events, no inherited prefix.
 *
 * @param count - event count.
 * @returns event list.
 */
function rootEvents(count) {
  const events = []
  for (let index = 0; index < count; index += 1) events.push(event('turn/start', index, { turn: index }))
  return events
}

/**
 * One synthetic fork log: `n` inherited events, the inherited marker, then own events.
 *
 * @param inherited - events copied from the parent.
 * @param own - events the child appended after forking.
 * @returns event list.
 */
function forkEvents(inherited, own = []) {
  const marker = event('session/end-seed', inherited.length, { inherited: true })
  return [...inherited, marker, ...own]
}

/**
 * Build one cache entry the way `trail.js` does.
 *
 * @param options - header fields plus the raw event log.
 * @returns cache entry.
 */
function entry({ id, createdAt, n = 0, isSeeded = false, origin, parentSession, events }) {
  return {
    header: {
      id,
      createdAt,
      isSeeded,
      ...(origin === undefined ? {} : { origin }),
      ...(parentSession === undefined ? {} : { parentSession }),
    },
    n,
    eventCount: events.length,
    hashes: prefixHashes(events),
  }
}

/**
 * Build the `Map` passed to `inferParents`.
 *
 * @param entries - cache entries.
 * @returns id-keyed map.
 */
function index(entries) {
  return new Map(entries.map((item) => [item.header.id, item]))
}

/**
 * @param map - parent map.
 * @param id - session id.
 * @returns parent id or null.
 */
function parentOf(map, id) {
  return map.get(id) ?? null
}

test('prefixHashes accumulates over the prefix', () => {
  const events = rootEvents(6)
  const hashes = prefixHashes(events)
  assert.equal(hashes.length, 6)
  const firstThree = prefixHashes(events.slice(0, 3))
  assert.equal(hashes[2], firstThree[2])
  assert.notEqual(hashes[3], firstThree[2])
})

test('extendPrefixHashes continues a fingerprint from its last hash', () => {
  const events = rootEvents(6)
  const full = prefixHashes(events)
  const short = prefixHashes(events.slice(0, 2))
  const extended = extendPrefixHashes(short, events)
  assert.deepEqual([...extended], [...full])
  assert.equal(extendPrefixHashes(full, events), full)
})

test('extendPrefixHashes stops at the hash cap', () => {
  const events = rootEvents(HASH_CAP + 2)
  const extended = extendPrefixHashes(prefixHashes(events.slice(0, 3)), events)
  assert.equal(extended.length, HASH_CAP)
  assert.equal(extended[HASH_CAP - 1], prefixHashes(events)[HASH_CAP - 1])
})

test('a truncated candidate only explains a later fork once extended', () => {
  const events = rootEvents(10)
  const truncated = {
    header: { id: 'parent', createdAt: 100, isSeeded: false },
    n: 0,
    eventCount: 10,
    hashes: prefixHashes(events.slice(0, 3)),
  }
  const child = entry({
    id: 'child',
    createdAt: 200,
    n: 7,
    isSeeded: true,
    events: forkEvents(events.slice(0, 7)),
  })
  assert.equal(parentOf(inferParents(['parent', 'child'], index([truncated, child])), 'child'), null)
  const fixed = { ...truncated, hashes: extendPrefixHashes(truncated.hashes, events) }
  assert.equal(parentOf(inferParents(['parent', 'child'], index([fixed, child])), 'child'), 'parent')
})

test('a single candidate becomes the parent', () => {
  const parentEvents = rootEvents(10)
  const root = entry({ id: 'parent', createdAt: 100, events: parentEvents })
  const child = entry({
    id: 'child',
    createdAt: 200,
    n: 5,
    isSeeded: true,
    events: forkEvents(parentEvents.slice(0, 5), [event('turn/start', 6, { turn: 1 })]),
  })
  const parents = inferParents(['parent', 'child'], index([root, child]))
  assert.equal(parentOf(parents, 'child'), 'parent')
})

test('sibling branches sharing the fork point are not parents', () => {
  const parentEvents = rootEvents(10)
  const root = entry({ id: 'parent', createdAt: 100, events: parentEvents })
  const siblingA = entry({
    id: 'siblingA',
    createdAt: 200,
    n: 5,
    isSeeded: true,
    events: forkEvents(parentEvents.slice(0, 5), [event('turn/start', 6, { turn: 1 })]),
  })
  const siblingB = entry({
    id: 'siblingB',
    createdAt: 300,
    n: 5,
    isSeeded: true,
    events: forkEvents(parentEvents.slice(0, 5), [event('turn/start', 6, { turn: 2 })]),
  })
  const parents = inferParents(['parent', 'siblingA', 'siblingB'], index([root, siblingA, siblingB]))
  assert.equal(parentOf(parents, 'siblingA'), 'parent')
  assert.equal(parentOf(parents, 'siblingB'), 'parent')
})

test('a deeper candidate wins over an older ancestor with the same prefix', () => {
  const events = rootEvents(6)
  const root = entry({ id: 'root', createdAt: 100, events })
  // A real fork's own events cannot match an older root's tail, but the
  // tie-break itself is what this case pins: prefer the larger inherited length.
  const middle = entry({
    id: 'middle',
    createdAt: 200,
    n: 3,
    isSeeded: true,
    events: [events[0], events[1], events[2], events[3], events[4], events[5]],
  })
  const child = entry({
    id: 'child',
    createdAt: 300,
    n: 6,
    isSeeded: true,
    events: forkEvents(events, [event('turn/start', 7, { turn: 1 })]),
  })
  const parents = inferParents(['root', 'middle', 'child'], index([root, middle, child]))
  assert.equal(parentOf(parents, 'child'), 'middle')
})

test('an exact tie stays unresolved', () => {
  const events = rootEvents(6)
  const rootA = entry({ id: 'rootA', createdAt: 100, events })
  const rootB = entry({ id: 'rootB', createdAt: 150, events })
  const child = entry({ id: 'child', createdAt: 300, n: 5, isSeeded: true, events: forkEvents(events.slice(0, 5)) })
  const parents = inferParents(['rootA', 'rootB', 'child'], index([rootA, rootB, child]))
  assert.equal(parentOf(parents, 'child'), null)
})

test('candidates created after the child are ignored', () => {
  const events = rootEvents(6)
  const later = entry({ id: 'later', createdAt: 400, events })
  const child = entry({ id: 'child', createdAt: 300, n: 5, isSeeded: true, events: forkEvents(events.slice(0, 5)) })
  const parents = inferParents(['later', 'child'], index([later, child]))
  assert.equal(parentOf(parents, 'child'), null)
})

test('candidates shorter than the inherited prefix are ignored', () => {
  const parentEvents = rootEvents(10)
  const short = entry({ id: 'short', createdAt: 100, events: parentEvents.slice(0, 3) })
  const child = entry({ id: 'child', createdAt: 300, n: 5, isSeeded: true, events: forkEvents(parentEvents.slice(0, 5)) })
  const parents = inferParents(['short', 'child'], index([short, child]))
  assert.equal(parentOf(parents, 'child'), null)
})

test('a prefix that differs before N stays unresolved', () => {
  const parentEvents = rootEvents(10)
  const different = [...parentEvents]
  different[4] = event('turn/end', 4, { turn: 4, reason: { kind: 'completed' } })
  const root = entry({ id: 'root', createdAt: 100, events: different })
  const child = entry({ id: 'child', createdAt: 300, n: 5, isSeeded: true, events: forkEvents(parentEvents.slice(0, 5)) })
  const parents = inferParents(['root', 'child'], index([root, child]))
  assert.equal(parentOf(parents, 'child'), null)
})

test('native subagent lineage never takes part', () => {
  const events = rootEvents(6)
  const subagent = entry({
    id: 'subagent',
    createdAt: 100,
    n: 0,
    isSeeded: false,
    origin: 'subagent',
    parentSession: 'owner',
    events,
  })
  const child = entry({ id: 'child', createdAt: 300, n: 5, isSeeded: true, events: forkEvents(events.slice(0, 5)) })
  const seededSubagent = entry({
    id: 'seededSubagent',
    createdAt: 350,
    n: 5,
    isSeeded: true,
    origin: 'subagent',
    parentSession: 'owner',
    events: forkEvents(events.slice(0, 5)),
  })
  const parents = inferParents(['subagent', 'child', 'seededSubagent'], index([subagent, child, seededSubagent]))
  assert.equal(parentOf(parents, 'child'), null)
  assert.equal(parentOf(parents, 'seededSubagent'), null)
})

test('a historical fork uses its recorded parentSession', () => {
  const events = rootEvents(6)
  const parent = entry({ id: 'parent', createdAt: 100, events })
  const oldFork = entry({
    id: 'oldFork',
    createdAt: 200,
    n: 5,
    isSeeded: true,
    parentSession: 'parent',
    events: forkEvents(events.slice(0, 5)),
  })
  const parents = inferParents(['parent', 'oldFork'], index([parent, oldFork]))
  assert.equal(parentOf(parents, 'oldFork'), 'parent')
})

test('an inherited prefix larger than the hash cap uses the parentSession header', () => {
  const parent = entry({ id: 'parent', createdAt: 100, events: rootEvents(3) })
  const oldFork = entry({
    id: 'bigFork',
    createdAt: 200,
    n: 9000,
    isSeeded: true,
    parentSession: 'parent',
    events: rootEvents(3),
  })
  const parents = inferParents(['parent', 'bigFork'], index([parent, oldFork]))
  assert.equal(parentOf(parents, 'bigFork'), 'parent')
})

test('an absent parentSession falls back to the inherited prefix', () => {
  const events = rootEvents(10)
  const root = entry({ id: 'root', createdAt: 100, events })
  const oldFork = entry({
    id: 'oldFork',
    createdAt: 300,
    n: 5,
    isSeeded: true,
    parentSession: 'archived',
    events: forkEvents(events.slice(0, 5)),
  })
  const parents = inferParents(['root', 'oldFork'], index([root, oldFork]))
  assert.equal(parentOf(parents, 'oldFork'), 'root')
})

test('a parentSession naming a hidden subagent degrades to a root', () => {
  const events = rootEvents(4)
  const subagent = entry({
    id: 'subagent',
    createdAt: 100,
    isSeeded: false,
    origin: 'subagent',
    parentSession: 'owner',
    events,
  })
  const oldFork = entry({
    id: 'oldFork',
    createdAt: 200,
    n: 3,
    isSeeded: true,
    parentSession: 'subagent',
    events: forkEvents(events.slice(0, 3)),
  })
  const parents = inferParents(['subagent', 'oldFork'], index([subagent, oldFork]))
  assert.equal(parentOf(parents, 'oldFork'), null)
})

test('a historical fork can still be the parent of a newer fork', () => {
  const parentEvents = rootEvents(10)
  const root = entry({ id: 'root', createdAt: 100, events: parentEvents })
  const oldForkEvents = forkEvents(parentEvents.slice(0, 5), [event('turn/start', 6, { turn: 1 })])
  const oldFork = entry({
    id: 'oldFork',
    createdAt: 200,
    n: 5,
    isSeeded: true,
    parentSession: 'root',
    events: oldForkEvents,
  })
  const child = entry({
    id: 'child',
    createdAt: 300,
    n: 7,
    isSeeded: true,
    events: forkEvents(oldForkEvents.slice(0, 7), [event('turn/start', 8, { turn: 2 })]),
  })
  const parents = inferParents(['root', 'oldFork', 'child'], index([root, oldFork, child]))
  assert.equal(parentOf(parents, 'oldFork'), 'root')
  assert.equal(parentOf(parents, 'child'), 'oldFork')
})

test('a parentSession cycle degrades instead of looping', () => {
  const events = rootEvents(6)
  const a = entry({ id: 'a', createdAt: 100, isSeeded: true, parentSession: 'b', events })
  const b = entry({ id: 'b', createdAt: 200, isSeeded: true, parentSession: 'a', events })
  const parents = inferParents(['a', 'b'], index([a, b]))
  assert.equal(parentOf(parents, 'a'), null)
  assert.equal(parentOf(parents, 'b'), 'a')
})

test('unseeded sessions are never inferred as children', () => {
  const events = rootEvents(6)
  const root = entry({ id: 'root', createdAt: 100, events })
  const other = entry({ id: 'other', createdAt: 300, isSeeded: false, events })
  const parents = inferParents(['root', 'other'], index([root, other]))
  assert.equal(parentOf(parents, 'other'), null)
})

test('normalizeState keeps shape and drops junk', () => {
  const state = normalizeState({
    version: 99,
    order: {
      'parent-a': ['child-b', 42, 'child-c', ''],
      'parent-b': 'not-an-array',
      '': ['ignored'],
    },
    collapsed: ['session-x', 'session-x', 7, ''],
    unknown: true,
  })
  assert.deepEqual(state, {
    version: 1,
    order: { 'parent-a': ['child-b', 'child-c'] },
    collapsed: ['session-x'],
    detached: [],
    display: { numbers: true },
  })
  assert.deepEqual(normalizeState(undefined), emptyState())
  assert.equal(normalizeState({ display: { numbers: false } }).display.numbers, false)
})

test('normalizeState keeps detached ids unique and non-empty', () => {
  const state = normalizeState({ detached: ['session-a', 'session-a', 7, '', 'session-b'] })
  assert.deepEqual(state.detached, ['session-a', 'session-b'])
  assert.deepEqual(normalizeState({}).detached, [])
  assert.deepEqual(emptyState().detached, [])
})
