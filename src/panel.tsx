import { Badge, Button, Heading, Row, Separator, Spinner, Stack, Text, atom, plugin, read, set } from 'orca'
import type { PanelContext } from 'orca'
import type { AgentUsage, HistorySession, UsageSnapshot } from './protocol'
import { formatDuration, formatObservedTime, sessionDuration, uniqueRenderKeys } from './usage'

const snapshot = atom<UsageSnapshot | null>(null)
const loading = atom(true)
const error = atom<string | null>(null)
const revision = atom(0)

const INVALID_SNAPSHOT_ERROR = 'Agent data could not be loaded because the response was invalid. Use Refresh to try again.'
const REQUEST_ERROR = 'Agent data could not be loaded. Use Refresh to try again.'

function validSnapshot(value: unknown): UsageSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<UsageSnapshot>
  if (!Array.isArray(candidate.agents) || !Array.isArray(candidate.sessions)) return null
  if (typeof candidate.sampledAt !== 'number' || !Number.isFinite(candidate.sampledAt)) return null
  if (typeof candidate.truncated !== 'boolean') return null
  if (candidate.historyError !== null && typeof candidate.historyError !== 'string') return null
  return candidate as UsageSnapshot
}

async function refresh() {
  set(loading, true)
  set(error, null)
  try {
    const next = validSnapshot(await plugin.request('usage.snapshot', { refresh: true }))
    if (!next) {
      set(error, INVALID_SNAPSHOT_ERROR)
      return
    }
    set(snapshot, next)
  } catch (reason) {
    const code = reason && typeof reason === 'object' && 'code' in reason ? String(reason.code) : ''
    set(error, code === 'capability_denied' || code === 'consent_required'
      ? 'Orca permission is required to read agent data.'
      : REQUEST_ERROR)
  } finally {
    set(loading, false)
  }
}

export function setup(ctx: PanelContext) {
  ctx.subscriptions.push(plugin.on('usage.changed', () => {
    set(revision, read(revision) + 1)
    void refresh()
  }))
  void refresh()
  const timer = globalThis.setInterval(() => {
    if (read(ctx.visible)) set(revision, read(revision) + 1)
  }, 1000)
  return () => globalThis.clearInterval(timer)
}

function stateTone(state: string): 'neutral' | 'success' | 'warning' {
  return state === 'working' ? 'success' : state === 'blocked' || state === 'waiting' ? 'warning' : 'neutral'
}

function renderKey(value: unknown, field: 'key' | 'sessionId', fallback: string): string {
  if (value && typeof value === 'object' && field in value) {
    const candidate = (value as Record<string, unknown>)[field]
    if (typeof candidate === 'string' && candidate.length > 0) return candidate
  }
  return fallback
}

function renderAgentRow(agent: AgentUsage, key: string, displayNow: number) {
  try {
    if (!agent || typeof agent !== 'object') throw new Error('invalid agent')
    if (typeof agent.title !== 'string' && agent.title !== null && agent.title !== undefined) throw new Error('invalid agent title')
    if (typeof agent.agent !== 'string' && agent.agent !== null && agent.agent !== undefined) throw new Error('invalid agent name')
    if (typeof agent.observedMs !== 'number' || !Number.isFinite(agent.observedMs) || agent.observedMs < 0) throw new Error('invalid observed time')
    if (agent.activeSince !== null && (typeof agent.activeSince !== 'number' || !Number.isFinite(agent.activeSince))) throw new Error('invalid active time')
    if (!['working', 'blocked', 'waiting', 'done'].includes(agent.state)) throw new Error('invalid agent state')
    const elapsed = agent.observedMs + (agent.state === 'working' && agent.activeSince !== null ? Math.max(0, displayNow - agent.activeSince) : 0)
    return (
      <Stack key={key} gap="xs">
        <Row justify="between" align="center">
          <Text weight="medium">{agent.title ?? agent.agent ?? 'Agent'}</Text>
          <Badge tone={stateTone(agent.state)}>{agent.state}</Badge>
        </Row>
        <Text muted size="xs">Observed working time: {formatObservedTime(elapsed)}</Text>
      </Stack>
    )
  } catch {
    return (
      <Stack key={key} gap="xs">
        <Text tone="danger">An agent entry could not be displayed because its data was invalid.</Text>
      </Stack>
    )
  }
}

function renderSessionRow(session: HistorySession, key: string, now: number) {
  try {
    if (!session || typeof session !== 'object') throw new Error('invalid session')
    if (typeof session.title !== 'string') throw new Error('invalid session title')
    if (typeof session.agent !== 'string') throw new Error('invalid session agent')
    if (session.branch !== null && typeof session.branch !== 'string') throw new Error('invalid session branch')
    if (typeof session.running !== 'boolean') throw new Error('invalid session running state')
    if (typeof session.totalTokens !== 'number' || !Number.isFinite(session.totalTokens)) throw new Error('invalid token count')
    if (typeof session.messageCount !== 'number' || !Number.isFinite(session.messageCount)) throw new Error('invalid message count')
    if (typeof session.updatedAt !== 'number' || !Number.isFinite(session.updatedAt)) throw new Error('invalid updated time')
    if (session.createdAt !== null && (typeof session.createdAt !== 'number' || !Number.isFinite(session.createdAt))) throw new Error('invalid created time')
    const updatedAt = new Date(session.updatedAt)
    if (Number.isNaN(updatedAt.getTime())) throw new Error('invalid updated date')
    return (
      <Stack key={key} gap="xs">
        <Row justify="between" align="center">
          <Text weight="medium" truncate>{session.title || 'Untitled session'}</Text>
          {session.running ? <Badge tone="success">Running</Badge> : null}
        </Row>
        <Text muted size="xs">{session.agent}{session.branch ? ` · ${session.branch}` : ''}</Text>
        <Text size="xs">{session.totalTokens.toLocaleString()} tokens · {session.messageCount.toLocaleString()} messages · {formatDuration(sessionDuration(session, now))}</Text>
        <Text muted size="xs">Updated {updatedAt.toLocaleString()}</Text>
      </Stack>
    )
  } catch {
    return (
      <Stack key={key} gap="xs">
        <Text tone="danger">A session entry could not be displayed because its data was invalid.</Text>
      </Stack>
    )
  }
}

function renderPanel() {
  const current = read(snapshot)
  const now = Date.now()
  const tick = read(revision)
  const isLoading = read(loading)
  const errorMessage = read(error)
  const displayNow = current ? current.sampledAt + (tick > 0 ? Math.max(0, now - current.sampledAt) : 0) : now
  const agentRenderKeys = current
    ? uniqueRenderKeys(current.agents.map((agent) => renderKey(agent, 'key', 'agent')))
    : []
  const sessionRenderKeys = current
    ? uniqueRenderKeys(current.sessions.map((session) => renderKey(session, 'sessionId', 'session')))
    : []
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading level={2}>Session Usage</Heading>
        <Button variant="ghost" icon="refresh" onPress={() => void refresh()}>Refresh</Button>
      </Row>
      <Text muted size="xs">Observed active time starts when this plugin observes an agent working. It covers time while enabled and does not include earlier history.</Text>
      {errorMessage ? <Text tone="danger">{errorMessage}</Text> : null}

      <Heading level={3}>Focused workspace agents</Heading>
      {isLoading && !current ? <Spinner label="Loading agent data" /> : null}
      {current?.agents.length ? current.agents.map((agent, index) => renderAgentRow(agent, agentRenderKeys[index], displayNow))
        : !isLoading && !errorMessage ? <Text muted>No agents in the focused workspace.</Text> : null}

      <Separator />
      <Heading level={3}>Recent agent sessions</Heading>
      {current?.historyError ? <Text tone="warning">{current.historyError}</Text> : null}
      {current?.truncated ? <Text tone="warning" size="xs">Showing the most recent 200 sessions. More history is available.</Text> : null}
      {current?.sessions.length ? current.sessions.map((session, index) => renderSessionRow(session, sessionRenderKeys[index], now))
        : current && !current.historyError ? <Text muted>No recent agent sessions.</Text> : null}

      <Separator />
      <Text muted size="xs">Orca does not expose live generation throughput, TTFT, cache usage, or per-step and per-model telemetry. These are not shown. Session history excludes Antigravity IDE conversations and subagent transcripts.</Text>
    </Stack>
  )
}

export default function Panel() {
  try {
    return renderPanel()
  } catch {
    return (
      <Stack gap="md">
        <Row justify="between" align="center">
          <Heading level={2}>Session Usage</Heading>
          <Button variant="ghost" icon="refresh" onPress={() => void refresh()}>Refresh</Button>
        </Row>
        <Text tone="danger">Session Usage could not be displayed due to an unexpected error. Use Refresh to try again.</Text>
      </Stack>
    )
  }
}
