import { assert, hostError, mockHost, mount, mountWorker, test } from 'orca/testing'
import * as panel from './panel'
import * as worker from './worker'
import { formatDuration, sessionDuration, updateInterval } from './usage'

test('shows available data and refreshes recent history', async () => {
  const host = mockHost({
    requests: {
      'usage.snapshot': {
        agents: [{ key: 'term-1', title: 'Codex', agent: 'codex', state: 'working', sessionId: 's1', observedMs: 0, activeSince: Date.now() }],
        sessions: [{ sessionId: 's1', agent: 'codex', title: 'Fix issue', branch: 'main', createdAt: 1000, updatedAt: 5000, messageCount: 4, totalTokens: 1200, running: true }],
        truncated: false,
        historyError: null,
        sampledAt: Date.now()
      }
    },
    results: {
      'agents.list': { agents: [{ terminalId: 'term-1', title: 'Codex', agent: 'codex', state: 'working', stateStartedAt: 1000, sessionId: 's1' }] },
      'agent.listSessions': { sessions: [{ sessionId: 's1', agent: 'codex', title: 'Fix issue', workspaceId: null, hostId: 'local', branch: 'main', createdAt: 1000, updatedAt: 5000, messageCount: 4, totalTokens: 1200, running: true }], truncated: false }
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Focused workspace agents' }))
  await view.settled()
  assert.ok(view.find({ text: /tokens/ }))
  await view.press({ text: 'Refresh' })
  assert.equal(host.callsOf('plugin.request').length, 2)
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('shows graceful panel request and history errors', async () => {
  const host = mockHost({
    requests: { 'usage.snapshot': () => { throw hostError('capability_denied') } }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: /permission is required/ }))
  await view.press({ text: 'Refresh' })
  assert.ok(view.find({ text: /permission is required/ }))
  await view.unmount()
})

test('accounts observed working intervals and formats history duration', () => {
  const initial = updateInterval(undefined, { key: 't', title: 'Agent', agent: 'codex', state: 'working', sessionId: 's' }, 1000, 0)
  const blocked = updateInterval(initial, { key: 't', title: 'Agent', agent: 'codex', state: 'blocked', sessionId: 's' }, 4000, 1000)
  assert.equal(blocked.observedMs, 3000)
  assert.equal(blocked.activeSince, null)
  assert.equal(formatDuration(3_661_000), '1h 1m')
  assert.equal(sessionDuration({ sessionId: 's', agent: 'codex', title: '', branch: null, createdAt: 1000, updatedAt: 5000, messageCount: 1, totalTokens: 3, running: false }, 6000), 4000)
})

test('worker persists status transitions and serves a snapshot', async () => {
  const host = mockHost({
    results: {
      'agents.list': { agents: [{ terminalId: 'term-1', title: 'Codex', agent: 'codex', state: 'working', stateStartedAt: 100, sessionId: 's1' }] },
      'agent.listSessions': { sessions: [], truncated: false }
    }
  })
  const instance = await mountWorker(worker, { host })
  await instance.emit('agent.status.changed', { workspaceId: null, paneKey: 'p1', terminalId: 'term-1', state: 'blocked', receivedAt: Date.now(), sessionId: 's1' })
  assert.ok(host.data().storage['observed-agent-usage-v1'])
  const result = await instance.request('usage.snapshot')
  assert.equal(result.agents[0].state, 'working')
  assert.equal(instance.refusals.length, 0)
  await instance.deactivate()
  const reloaded = await mountWorker(worker, { host })
  const afterReload = await reloaded.request('usage.snapshot')
  assert.equal(afterReload.agents[0].sessionId, 's1')
  assert.equal(reloaded.refusals.length, 0)
  await reloaded.deactivate()
})
