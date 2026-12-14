import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createStateSync } from '../core/state-sync.js'

const RealWebSocket = globalThis.WebSocket

class FakeSocket {
  static all = []
  static OPEN = 1
  constructor(url) {
    this.url = url
    this.readyState = 0
    FakeSocket.all.push(this)
  }
  open() { this.readyState = 1; this.onopen?.() }
  drop() { this.readyState = 3; this.onclose?.() }
  close() { this.readyState = 3; queueMicrotask(() => this.onclose?.()) }
  send() {}
}

afterEach(() => {
  globalThis.WebSocket = RealWebSocket
  FakeSocket.all = []
})

describe('connection state', () => {
  it('reports connecting, open, closed on a drop and connecting again on the reconnect attempt', async () => {
    globalThis.WebSocket = FakeSocket
    let seen = []
    const sync = createStateSync({ reconnectMs: 5 })
    sync.connect('ws://host/ws/state', { onStatus: (status) => seen.push(status) })
    assert.equal(sync.status, 'connecting')
    FakeSocket.all[0].open()
    assert.equal(sync.status, 'open')
    FakeSocket.all[0].drop()
    assert.equal(sync.status, 'closed')
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(seen, ['connecting', 'open', 'closed', 'connecting'])
    FakeSocket.all[1].open()
    assert.equal(sync.status, 'open')
    sync.disconnect()
  })

  it('stays idle after disconnect and does not reconnect', async () => {
    globalThis.WebSocket = FakeSocket
    const sync = createStateSync({ reconnectMs: 5 })
    sync.connect('ws://host/ws/state')
    FakeSocket.all[0].open()
    sync.disconnect()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(sync.status, 'idle')
    assert.equal(FakeSocket.all.length, 1)
  })

  it('cancels a pending reconnect when disconnected after a drop', async () => {
    globalThis.WebSocket = FakeSocket
    const sync = createStateSync({ reconnectMs: 5 })
    sync.connect('ws://host/ws/state')
    FakeSocket.all[0].open()
    FakeSocket.all[0].drop()
    sync.disconnect()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(sync.status, 'idle')
    assert.equal(FakeSocket.all.length, 1)
  })

  it('resumes when connect is called again after disconnect', () => {
    globalThis.WebSocket = FakeSocket
    const sync = createStateSync({ reconnectMs: 5 })
    sync.connect('ws://host/ws/state')
    sync.disconnect()
    sync.connect()
    assert.equal(FakeSocket.all.length, 2)
    assert.equal(sync.status, 'connecting')
    sync.disconnect()
  })
})
