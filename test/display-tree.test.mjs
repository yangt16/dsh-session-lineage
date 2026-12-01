import assert from 'node:assert/strict'
import test from 'node:test'

// client.js is a browser bundle: outside a page it registers nothing and exposes
// its pure display helpers on globalThis for these tests.
await import('../lib/client.js')
const { computePlan, displayParents, visibleNumbers } = globalThis.__DSH_SESSION_LINEAGE_TEST__

/**
 * One lineage node as the host returns it.
 *
 * @param id - session id.
 * @param createdAt - creation epoch ms.
 * @param parentId - inferred parent id, or null for a root.
 * @returns lineage node.
 */
function node(id, createdAt = 0, parentId = null) {
  return { id, createdAt, parentId }
}

/**
 * Deterministic option bag for `computePlan`.
 *
 * @param overrides - partial overrides.
 * @returns option bag.
 */
function options(overrides = {}) {
  return {
    nativeRank: new Map(),
    collapsed: new Set(),
    detached: new Set(),
    order: {},
    ...overrides,
  }
}

test('displayParents follows inferred parents', () => {
  const sessions = [node('a'), node('b', 1, 'a'), node('c', 2, 'b')]
  const parents = displayParents(sessions, new Set())
  assert.equal(parents.get('a'), null)
  assert.equal(parents.get('b'), 'a')
  assert.equal(parents.get('c'), 'b')
})

test('displayParents lifts a detached session one level', () => {
  const sessions = [node('a'), node('b', 1, 'a'), node('c', 2, 'b'), node('d', 3, 'c')]
  const parents = displayParents(sessions, new Set(['b', 'c']))
  assert.equal(parents.get('b'), null)
  assert.equal(parents.get('c'), null)
  assert.equal(parents.get('d'), 'c')
})

test('displayParents drops a dangling inferred parent', () => {
  const sessions = [node('a'), node('b', 1, 'missing')]
  const parents = displayParents(sessions, new Set())
  assert.equal(parents.get('a'), null)
  assert.equal(parents.get('b'), null)
})

test('computePlan orders parents first and children right after', () => {
  const sessions = [node('r2', 200), node('c1', 150, 'r1'), node('r1', 100), node('g1', 160, 'c1')]
  const plan = computePlan(sessions, options())
  assert.equal(plan.get('r1').orderIndex, 0)
  assert.equal(plan.get('c1').orderIndex, 1)
  assert.equal(plan.get('g1').orderIndex, 2)
  assert.equal(plan.get('r2').orderIndex, 3)
  assert.equal(plan.get('r1').depth, 0)
  assert.equal(plan.get('c1').depth, 1)
  assert.equal(plan.get('g1').depth, 2)
  assert.equal(plan.get('r1').hasChildren, true)
  assert.equal(plan.get('c1').parent, 'r1')
  assert.equal(plan.get('r1').parent, null)
})

test('computePlan hides a collapsed subtree', () => {
  const sessions = [node('r', 100), node('c', 110, 'r'), node('g', 120, 'c')]
  const plan = computePlan(sessions, options({ collapsed: new Set(['r']) }))
  assert.equal(plan.get('r').hidden, false)
  assert.equal(plan.get('c').hidden, true)
  assert.equal(plan.get('g').hidden, true)
})

test('computePlan honors the saved manual order before creation time', () => {
  const sessions = [node('a', 100), node('b', 200), node('c', 300)]
  const plan = computePlan(sessions, options({ order: { root: ['c', 'a'] } }))
  assert.deepEqual([...plan.keys()], ['c', 'a', 'b'])
})

test('computePlan falls back to the native order on equal timestamps', () => {
  const sessions = [node('a', 100), node('b', 100)]
  const plan = computePlan(sessions, options({ nativeRank: new Map([['a', 1], ['b', 0]]) }))
  assert.deepEqual([...plan.keys()], ['b', 'a'])
})

test('visibleNumbers only counts rendered rows', () => {
  const sessions = [node('a', 100), node('b', 200), node('c', 300)]
  const plan = computePlan(sessions, options())
  const numbers = visibleNumbers(plan, new Set(['a', 'c']))
  assert.equal(numbers.get('a'), '1.')
  assert.equal(numbers.get('c'), '2.')
  assert.equal(numbers.has('b'), false)
})

test('visibleNumbers numbers a child under its rendered parent', () => {
  const sessions = [node('p', 100), node('c1', 110, 'p'), node('c2', 120, 'p'), node('r', 200)]
  const plan = computePlan(sessions, options())
  const numbers = visibleNumbers(plan, new Set(['p', 'c1', 'c2', 'r']))
  assert.equal(numbers.get('p'), '1.')
  assert.equal(numbers.get('c1'), '1.1')
  assert.equal(numbers.get('c2'), '1.2')
  assert.equal(numbers.get('r'), '2.')
})

test('visibleNumbers treats a hidden parent as a root', () => {
  const sessions = [node('p', 100), node('c', 110, 'p')]
  const plan = computePlan(sessions, options())
  const numbers = visibleNumbers(plan, new Set(['c']))
  assert.equal(numbers.get('c'), '1.')
})

test('computePlan stays fast on a large workspace', () => {
  const sessions = []
  for (let index = 0; index < 4000; index += 1) {
    sessions.push(node(`s${index}`, index, index === 0 ? null : `s${Math.floor((index - 1) / 4)}`))
  }
  const started = Date.now()
  const plan = computePlan(sessions, options())
  const elapsed = Date.now() - started
  assert.equal(plan.size, sessions.length)
  assert.ok(plan.get('s0').depth === 0)
  assert.ok(elapsed < 2000, `computePlan took ${elapsed}ms`)
})
