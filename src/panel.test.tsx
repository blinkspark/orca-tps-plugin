import { assert, hostError, mockHost, mount, mountWorker, test } from 'orca/testing'
import * as panel from './panel'
import * as worker from './worker'
import type { UsageSnapshot } from './protocol'
import { dedupeSessions, formatDuration, sessionDuration, uniqueRenderKeys, updateInterval } from './usage'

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

test('shows generic request failures visibly and keeps Refresh retry', async () => {
  const host = mockHost({
    requests: { 'usage.snapshot': () => { throw new Error('worker crashed') } }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: /Agent data could not be loaded\. Use Refresh to try again\./ }))
  assert.ok(view.find({ text: 'Refresh' }))
  assert.equal(view.find({ text: /Loading agent data/ }), null)
  await view.press({ text: 'Refresh' })
  assert.equal(host.callsOf('plugin.request').length, 2)
  assert.ok(view.find({ text: /Agent data could not be loaded/ }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows snapshot historyError visibly', async () => {
  const host = mockHost({
    requests: {
      'usage.snapshot': {
        agents: [],
        sessions: [],
        truncated: false,
        historyError: 'Session history is unavailable on this Orca version or surface.',
        sampledAt: Date.now()
      }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: /Session history is unavailable on this Orca version or surface\./ }))
  assert.ok(view.find({ text: 'Refresh' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows a visible error for an invalid snapshot response', async () => {
  const host = mockHost({
    requests: {
      'usage.snapshot': { agents: 'invalid' } as unknown as UsageSnapshot
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: /response was invalid\. Use Refresh to try again\./ }))
  assert.equal(view.find({ text: /Loading agent data/ }), null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('shows visible fallback errors for malformed agents and sessions', async () => {
  const host = mockHost({
    requests: {
      'usage.snapshot': {
        agents: [{ key: 'bad-agent', title: 'Broken', agent: 'codex', state: 'unknown', sessionId: null, observedMs: 0, activeSince: null }],
        sessions: [{ sessionId: 'bad-session', agent: 'codex', title: 'Broken', branch: null, createdAt: 1000, updatedAt: 2000, messageCount: 1, totalTokens: 'bad', running: false }],
        truncated: false,
        historyError: null,
        sampledAt: Date.now()
      } as unknown as UsageSnapshot
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: /An agent entry could not be displayed because its data was invalid\./ }))
  assert.ok(view.find({ text: /A session entry could not be displayed because its data was invalid\./ }))
  assert.deepEqual(view.errors, [])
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

test('renders duplicate sessionIds and agent keys without duplicate-key errors', async () => {
  const host = mockHost({
    requests: {
      'usage.snapshot': {
        agents: [
          { key: 'term-1', title: 'Codex', agent: 'codex', state: 'working', sessionId: 's1', observedMs: 0, activeSince: Date.now() },
          { key: 'term-1', title: 'Codex again', agent: 'codex', state: 'done', sessionId: 's1', observedMs: 1000, activeSince: null }
        ],
        sessions: [
          { sessionId: 's1', agent: 'codex', title: 'Older duplicate', branch: 'main', createdAt: 1000, updatedAt: 2000, messageCount: 1, totalTokens: 10, running: false },
          { sessionId: 's1', agent: 'codex', title: 'Newest duplicate', branch: 'main', createdAt: 1000, updatedAt: 5000, messageCount: 4, totalTokens: 1200, running: true }
        ],
        truncated: false,
        historyError: null,
        sampledAt: Date.now()
      }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: /1,200 tokens/ }))
  assert.ok(view.find({ text: /Older duplicate/ }))
  assert.ok(view.find({ text: /Newest duplicate/ }))
  assert.equal(view.findAll({ text: /Observed working time/ }).length, 2)
  assert.deepEqual(view.errors, [])
  assert.ok(!view.warnings.some((warning) => /duplicate key/i.test(warning)))
  await view.unmount()
})

test('deduplicates sessions by sessionId and disambiguates render keys', () => {
  const base = { agent: 'codex', branch: 'main', createdAt: 1000, messageCount: 1, totalTokens: 10, running: false }
  const older = { ...base, sessionId: 's1', title: 'Older', updatedAt: 2000 }
  const newer = { ...base, sessionId: 's1', title: 'Newer', updatedAt: 5000 }
  const tiedMoreMessages = { ...base, sessionId: 's1', title: 'Tied winner', updatedAt: 5000, messageCount: 3 }
  const other = { ...base, sessionId: 's2', title: 'Other', updatedAt: 3000 }
  const deduped = dedupeSessions([older, other, newer, tiedMoreMessages])
  assert.deepEqual(deduped.map((session) => session.sessionId), ['s1', 's2'])
  assert.equal(deduped[0].title, 'Tied winner')
  assert.deepEqual(dedupeSessions([other, tiedMoreMessages, newer, older]).map((session) => session.sessionId), ['s2', 's1'])
  assert.equal(dedupeSessions([other, tiedMoreMessages, newer, older]).find((session) => session.sessionId === 's1')?.title, 'Tied winner')
  assert.deepEqual(dedupeSessions([]), [])
  assert.deepEqual(uniqueRenderKeys(['a', 'b', 'a', 'a#2', 'a']), ['a', 'b', 'a#2', 'a#2#2', 'a#3'])
})

test('worker deduplicates history sessions and focused agent keys in its snapshot', async () => {
  const host = mockHost({
    results: {
      'agents.list': {
        agents: [
          { terminalId: 'term-1', title: 'Codex', agent: 'codex', state: 'working', stateStartedAt: 100, sessionId: 's1' },
          { terminalId: 'term-1', title: 'Codex duplicate', agent: 'codex', state: 'working', stateStartedAt: 100, sessionId: 's1' }
        ]
      },
      'agent.listSessions': {
        sessions: [
          { sessionId: 's1', agent: 'codex', title: 'Older', workspaceId: null, hostId: 'local', branch: 'main', createdAt: 1000, updatedAt: 2000, messageCount: 1, totalTokens: 10, running: false },
          { sessionId: 's2', agent: 'claude', title: 'Other', workspaceId: null, hostId: 'local', branch: null, createdAt: 1000, updatedAt: 3000, messageCount: 2, totalTokens: 20, running: false },
          { sessionId: 's1', agent: 'codex', title: 'Newer', workspaceId: null, hostId: 'local', branch: 'main', createdAt: 1000, updatedAt: 5000, messageCount: 4, totalTokens: 1200, running: true }
        ],
        truncated: true
      }
    }
  })
  const instance = await mountWorker(worker, { host })
  const result = await instance.request('usage.snapshot')
  assert.equal(result.agents.length, 1)
  assert.equal(result.agents[0].key, 'term-1')
  assert.deepEqual(result.sessions.map((session) => session.sessionId), ['s1', 's2'])
  assert.equal(result.sessions[0].title, 'Newer')
  assert.equal(result.sessions[0].totalTokens, 1200)
  assert.equal(result.truncated, true)
  assert.equal(result.historyError, null)
  assert.equal(instance.refusals.length, 0)
  await instance.deactivate()
})

test('worker preserves history error behavior when listing sessions fails', async () => {
  const host = mockHost({
    results: {
      'agents.list': { agents: [] },
      'agent.listSessions': () => { throw hostError('not_permitted') }
    }
  })
  const instance = await mountWorker(worker, { host })
  const result = await instance.request('usage.snapshot')
  assert.deepEqual(result.sessions, [])
  assert.equal(result.truncated, false)
  assert.match(result.historyError ?? '', /unavailable/)
  assert.equal(instance.refusals.length, 0)
  await instance.deactivate()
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
