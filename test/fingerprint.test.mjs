import test from 'node:test'
import assert from 'node:assert/strict'

import { decodeFingerprint, encodeFingerprint } from '../lib/fingerprint-store.js'

test('fingerprint encode/decode round trip', () => {
  const hashes = new Uint32Array([1, 4294967295, 123456789])
  const entry = {
    header: { id: 'session-a', createdAt: 123, isSeeded: true, origin: 'user' },
    n: 2,
    eventCount: 3,
    hashes,
  }
  const record = encodeFingerprint(entry)
  assert.equal(record.n, 2)
  assert.equal(record.eventCount, 3)
  assert.equal(record.isSeeded, true)
  assert.equal(record.origin, 'user')

  const decoded = decodeFingerprint('session-a', record)
  assert.equal(decoded.header.id, 'session-a')
  assert.equal(decoded.header.createdAt, 123)
  assert.equal(decoded.header.isSeeded, true)
  assert.equal(decoded.header.origin, 'user')
  assert.equal(decoded.header.parentSession, undefined)
  assert.equal(decoded.n, 2)
  assert.equal(decoded.eventCount, 3)
  assert.deepEqual([...decoded.hashes], [...hashes])
})

test('fingerprint decode tolerates missing optional fields', () => {
  const decoded = decodeFingerprint('session-b', { hashes: '', n: 0, eventCount: 0 })
  assert.equal(decoded.header.id, 'session-b')
  assert.equal(decoded.header.isSeeded, false)
  assert.equal(decoded.header.origin, undefined)
  assert.equal(decoded.hashes.length, 0)
})
