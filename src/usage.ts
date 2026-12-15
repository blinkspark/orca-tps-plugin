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
