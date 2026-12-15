import type { AgentUsage, HistorySession } from './protocol'

export const MAX_TRACKED_AGENTS = 200

export function agentKey(agent: Pick<AgentUsage, 'key'>): string {
  return agent.key
}

export function updateInterval(
  previous: AgentUsage | undefined,
  next: Pick<AgentUsage, 'key' | 'title' | 'agent' | 'state' | 'sessionId'>,
  at: number,
  startedAt: number
): AgentUsage {
  const safeAt = Number.isFinite(at) && at >= 0 ? at : Date.now()
  const eventAt = safeAt
  const unchangedSession = previous?.sessionId === next.sessionId
  let observedMs = unchangedSession ? previous?.observedMs ?? 0 : 0

  if (previous?.state === 'working' && previous.activeSince !== null && unchangedSession) {
    observedMs += Math.max(0, eventAt - previous.activeSince)
  }

  const stateChanged = previous?.state !== next.state || !unchangedSession
  const activeSince = next.state === 'working'
    ? (stateChanged ? eventAt : previous?.activeSince ?? eventAt)
    : null

  // State start timestamps never backfill time from before this plugin observed the transition.
  void startedAt
  return { ...next, observedMs, activeSince }
}

export function pruneAgents(agents: AgentUsage[], keep = MAX_TRACKED_AGENTS): AgentUsage[] {
  if (agents.length <= keep) return agents
  return [...agents]
    .sort((a, b) => Number(b.activeSince !== null) - Number(a.activeSince !== null))
    .slice(0, keep)
}

function sessionFreshness(session: HistorySession): number {
  return Number.isFinite(session.updatedAt) ? session.updatedAt : Number.NEGATIVE_INFINITY
}

function sessionTieBreak(session: HistorySession): string {
  return `${session.title}\u0000${session.branch ?? ''}\u0000${session.agent}`
}

function preferSession(candidate: HistorySession, current: HistorySession): boolean {
  const candidateFreshness = sessionFreshness(candidate)
  const currentFreshness = sessionFreshness(current)
  if (candidateFreshness !== currentFreshness) return candidateFreshness > currentFreshness
  if (candidate.messageCount !== current.messageCount) return candidate.messageCount > current.messageCount
  if (candidate.totalTokens !== current.totalTokens) return candidate.totalTokens > current.totalTokens
  if (candidate.running !== current.running) return candidate.running
  return sessionTieBreak(candidate) > sessionTieBreak(current)
}

export function dedupeSessions(sessions: HistorySession[]): HistorySession[] {
  const byId = new Map<string, HistorySession>()
  for (const session of sessions) {
    const existing = byId.get(session.sessionId)
    if (!existing || preferSession(session, existing)) byId.set(session.sessionId, session)
  }
  return [...byId.values()]
}

export function uniqueRenderKeys(keys: string[]): string[] {
  const used = new Set<string>()
  const nextSuffix = new Map<string, number>()
  return keys.map((key) => {
    let candidate = key
    if (used.has(candidate)) {
      let suffix = nextSuffix.get(key) ?? 2
      while (used.has(`${key}#${suffix}`)) suffix += 1
      candidate = `${key}#${suffix}`
      nextSuffix.set(key, suffix + 1)
    } else {
      nextSuffix.set(key, 2)
    }
    used.add(candidate)
    return candidate
  })
}

export function sessionDuration(session: HistorySession, now: number): number | null {
  if (session.createdAt === null || !Number.isFinite(session.createdAt)) return null
  const end = session.running ? now : session.updatedAt
  if (!Number.isFinite(end) || end < session.createdAt) return null
  return end - session.createdAt
}

export function formatDuration(milliseconds: number | null): string {
  if (milliseconds === null || !Number.isFinite(milliseconds) || milliseconds < 0) return 'Unavailable'
  const totalMinutes = Math.floor(milliseconds / 60_000)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m`
}

export function formatObservedTime(milliseconds: number): string {
  return formatDuration(milliseconds)
}
