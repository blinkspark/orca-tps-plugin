import type { OrcaWorkerApi } from 'orca/worker'
import type { AgentUsage, HistorySession, UsageSnapshot } from './protocol'
import { dedupeSessions, pruneAgents, updateInterval } from './usage'

const STORAGE_KEY = 'observed-agent-usage-v1'
const MAX_HISTORY = 200

type StoredUsage = { agents: AgentUsage[]; eventTimes: Record<string, number> }

function validStored(value: unknown): StoredUsage {
  if (!value || typeof value !== 'object') return { agents: [], eventTimes: {} }
  const record = value as Partial<StoredUsage>
  const agents = Array.isArray(record.agents) ? record.agents.filter((entry): entry is AgentUsage => {
    if (!entry || typeof entry !== 'object') return false
    const candidate = entry as AgentUsage
    return typeof candidate.key === 'string' && typeof candidate.state === 'string' &&
      typeof candidate.observedMs === 'number' && Number.isFinite(candidate.observedMs) && candidate.observedMs >= 0 &&
      (candidate.activeSince === null || (typeof candidate.activeSince === 'number' && Number.isFinite(candidate.activeSince))) &&
      ['working', 'blocked', 'waiting', 'done'].includes(candidate.state)
  }) : []
  const eventTimes = record.eventTimes && typeof record.eventTimes === 'object'
    ? Object.fromEntries(Object.entries(record.eventTimes).filter(([, time]) => Number.isFinite(time)).slice(-400))
    : {}
  return { agents: pruneAgents(agents), eventTimes }
}

function publicError(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
  if (code === 'capability_denied' || code === 'consent_required') return 'History access is unavailable until permission is granted.'
  if (code === 'not_permitted') return 'Session history is unavailable on this Orca version or surface.'
  return 'Session history could not be loaded. Use Refresh to try again.'
}

export default async function activate(orca: OrcaWorkerApi) {
  const stored = validStored(await orca.storage.get(STORAGE_KEY))
  const state: StoredUsage = stored
  const save = async () => orca.storage.set(STORAGE_KEY, state as unknown as import('orca/host').JsonValue)

  const agentsResult = await orca.host.call('agents.list')
  const now = Date.now()
  for (const prior of state.agents) {
    if (prior.activeSince !== null) {
      prior.observedMs += Math.max(0, now - prior.activeSince)
      prior.activeSince = null
      prior.state = 'done'
    }
  }
  const current = agentsResult.agents.map((agent, index) => {
    const key = agent.terminalId ?? agent.sessionId ?? `focused-${index}`
    const prior = state.agents.find((item) => item.key === key || (agent.sessionId && item.sessionId === agent.sessionId))
    const observedPrior = prior?.activeSince !== null && prior?.activeSince !== undefined
      ? { ...prior, observedMs: prior.observedMs + Math.max(0, now - prior.activeSince), activeSince: null, state: 'done' as const }
      : prior
    const record = updateInterval(observedPrior, {
      key,
      title: agent.title,
      agent: agent.agent,
      state: agent.state,
      sessionId: agent.sessionId ?? null
    }, now, agent.stateStartedAt)
    // A reload cannot prove how long the agent has already been working.
    if (agent.state === 'working' && record.activeSince !== null && (!prior || prior.activeSince === null)) {
      record.activeSince = now
    }
    return record
  })
  const activeKeys = new Set(current.map((agent) => agent.key))
  for (const prior of state.agents) {
    if (!activeKeys.has(prior.key) && prior.activeSince !== null) {
      prior.observedMs += Math.max(0, now - prior.activeSince)
      prior.activeSince = null
      prior.state = 'done'
    }
  }
  for (const listed of current) {
    const index = state.agents.findIndex((item) => item.key === listed.key)
    if (index >= 0) state.agents[index] = listed
    else state.agents.unshift(listed)
  }
  state.agents = pruneAgents(state.agents)

  orca.events.on('agent.status.changed', async (event) => {
    if (!event.terminalId) return
    const key = event.terminalId ?? event.sessionId ?? event.paneKey
    const receivedAt = Number.isFinite(event.receivedAt) && event.receivedAt >= 0 ? event.receivedAt : Date.now()
    const stateStartedAt = event.mainAgent?.state === event.state && Number.isFinite(event.mainAgent.stateStartedAt)
      ? event.mainAgent.stateStartedAt
      : receivedAt
    const timestamp = Math.min(Math.max(0, stateStartedAt), Date.now())
    if (timestamp < (state.eventTimes[key] ?? 0)) return
    state.eventTimes[key] = timestamp
    const eventKeys = Object.keys(state.eventTimes)
    if (eventKeys.length > 400) {
      eventKeys.sort((left, right) => state.eventTimes[left] - state.eventTimes[right])
      for (const expiredKey of eventKeys.slice(0, eventKeys.length - 400)) delete state.eventTimes[expiredKey]
    }
    const previous = state.agents.find((item) => item.key === key || (event.sessionId && item.sessionId === event.sessionId))
    if (previous && previous.state !== event.state) {
      const eventPrior = previous.activeSince !== null
        ? { ...previous, observedMs: previous.observedMs + Math.max(0, timestamp - previous.activeSince), activeSince: null }
        : previous
      const next = updateInterval(eventPrior, {
        key,
        title: event.title ?? previous.title,
        agent: previous.agent,
        state: event.state,
        sessionId: event.sessionId ?? previous.sessionId
      }, timestamp, timestamp)
      const index = state.agents.indexOf(previous)
      state.agents[index] = next
      state.agents = pruneAgents(state.agents)
      await save()
      orca.panels.post('usage.changed', { changedAt: timestamp })
      return
    }
    const eventPrior = previous?.activeSince !== null && previous?.activeSince !== undefined
      ? { ...previous, observedMs: previous.observedMs + Math.max(0, timestamp - previous.activeSince), activeSince: null }
      : previous
    const next = updateInterval(eventPrior, {
      key,
      title: event.title ?? previous?.title ?? null,
      agent: previous?.agent ?? null,
      state: event.state,
      sessionId: event.sessionId ?? previous?.sessionId ?? null
    }, timestamp, timestamp)
    const index = state.agents.findIndex((item) => item.key === key || (event.sessionId && item.sessionId === event.sessionId))
    if (index >= 0) state.agents[index] = next
    else state.agents.unshift(next)
    state.agents = pruneAgents(state.agents)
    await save()
    orca.panels.post('usage.changed', { changedAt: timestamp })
  })

  orca.panels.handle('usage.snapshot', async (_input, context): Promise<UsageSnapshot> => {
    const agents = await orca.host.call('agents.list')
    const sampledAt = Date.now()
    for (const agent of agents.agents) {
      const key = agent.terminalId ?? agent.sessionId ?? `focused-${agent.title ?? 'agent'}`
      const previous = state.agents.find((item) => item.key === key || (agent.sessionId && item.sessionId === agent.sessionId))
      const observedPrior = previous?.activeSince !== null && previous?.activeSince !== undefined
        ? { ...previous, observedMs: previous.observedMs + Math.max(0, sampledAt - previous.activeSince), activeSince: null, state: 'done' as const }
        : previous
      const next = updateInterval(observedPrior, {
        key,
        title: agent.title,
        agent: agent.agent,
        state: agent.state,
        sessionId: agent.sessionId ?? null
      }, sampledAt, sampledAt)
      if (agent.state === 'working' && next.activeSince !== null && (!previous || previous.activeSince === null)) next.activeSince = sampledAt
      const index = state.agents.findIndex((item) => item.key === key)
      if (index >= 0) state.agents[index] = next
      else state.agents.unshift(next)
    }
    const focusedKeys = [...new Set(agents.agents.map((agent) => agent.terminalId ?? agent.sessionId ?? `focused-${agent.title ?? 'agent'}`))]
    const activeKeys = new Set(focusedKeys)
    for (const prior of state.agents) {
      if (!activeKeys.has(prior.key) && prior.activeSince !== null) {
        prior.observedMs += Math.max(0, sampledAt - prior.activeSince)
        prior.activeSince = null
        prior.state = 'done'
      }
    }
    state.agents = pruneAgents(state.agents)

    let sessions: HistorySession[] = []
    let truncated = false
    let historyError: string | null = null
    try {
      const history = await orca.host.call('agent.listSessions', { limit: MAX_HISTORY }, { signal: context.signal })
      sessions = dedupeSessions(history.sessions.map(({ sessionId, agent, title, branch, createdAt, updatedAt, messageCount, totalTokens, running }) =>
        ({ sessionId, agent, title, branch, createdAt, updatedAt, messageCount, totalTokens, running })))
      truncated = history.truncated
    } catch (error) {
      historyError = publicError(error)
    }
    await save()
    return {
      agents: focusedKeys.flatMap((key) => {
        const tracked = state.agents.find((agent) => agent.key === key)
        return tracked ? [tracked] : []
      }),
      sessions,
      truncated,
      historyError,
      sampledAt
    }
  })
}
