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

  it('resumes within an epoch and requests a fresh snapshot on a gap', async () => {
    globalThis.WebSocket = FakeSocket
    let sync = createStateSync({ reconnectMs: 5 })
    let url = 'ws://host/ws/state'
    let deliver = (socket, method, params) => socket.onmessage({ data: JSON.stringify({ method, params }) })
    sync.connect(url)
    let first = FakeSocket.all[0]
    first.open()
    deliver(first, 'snapshot', { epoch: 'host', v: 3, state: { tasks: [] } })
    first.drop()
    await new Promise(resolve => setTimeout(resolve, 20))
    let next = FakeSocket.all[1]
    assert.equal(next.url, url + '?since=3&epoch=host')
    next.open()
    let ops = [{ op: 'push', path: 'tasks', value: 1 }]
    deliver(next, 'patch', { epoch: 'host', base: 3, v: 4, ops })
    deliver(next, 'patch', { epoch: 'host', base: 5, v: 6, ops })
    assert.deepEqual(sync.get('tasks'), [1])
    await new Promise(resolve => setTimeout(resolve, 20))
    let fresh = FakeSocket.all[2]
    assert.equal(fresh.url, url)
    fresh.open()
    deliver(fresh, 'snapshot', { epoch: 'next', v: 1, state: { tasks: [2] } })
    deliver(next, 'patch', { epoch: 'host', base: 4, v: 5, ops })
    assert.deepEqual(sync.get('tasks'), [2])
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
