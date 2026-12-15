import { Badge, Button, Heading, Row, Separator, Spinner, Stack, Text, atom, plugin, read, set } from 'orca'
import type { PanelContext } from 'orca'
import type { UsageSnapshot } from './protocol'
import { formatDuration, formatObservedTime, sessionDuration, uniqueRenderKeys } from './usage'

const snapshot = atom<UsageSnapshot | null>(null)
const loading = atom(true)
const error = atom<string | null>(null)
const revision = atom(0)

async function refresh() {
  set(loading, true)
  set(error, null)
  try {
    set(snapshot, await plugin.request('usage.snapshot', { refresh: true }))
  } catch (reason) {
    const code = reason && typeof reason === 'object' && 'code' in reason ? String(reason.code) : ''
    set(error, code === 'capability_denied' || code === 'consent_required'
      ? 'Orca permission is required to read agent data.'
      : 'Agent data could not be loaded. Use Refresh to try again.')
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

export default function Panel() {
  const current = read(snapshot)
  const now = Date.now()
  const tick = read(revision)
  const isLoading = read(loading)
  const errorMessage = read(error)
  const displayNow = current ? current.sampledAt + (tick > 0 ? Math.max(0, now - current.sampledAt) : 0) : now
  const agentRenderKeys = current ? uniqueRenderKeys(current.agents.map((agent) => agent.key)) : []
  const sessionRenderKeys = current ? uniqueRenderKeys(current.sessions.map((session) => session.sessionId)) : []
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading level={2}>Session Usage</Heading>
        <Button variant="ghost" icon="refresh" onPress={() => void refresh()}>Refresh</Button>
      </Row>
      <Text muted size="xs">Observed active time starts when this plugin observes an agent working. It covers time while enabled and does not include earlier history.</Text>

      <Heading level={3}>Focused workspace agents</Heading>
      {isLoading && !current ? <Spinner label="Loading agent data" /> : null}
      {errorMessage ? <Text tone="danger">{errorMessage}</Text> : null}
      {current?.agents.length ? current.agents.map((agent, index) => {
        const elapsed = agent.observedMs + (agent.state === 'working' && agent.activeSince !== null ? Math.max(0, displayNow - agent.activeSince) : 0)
        return (
          <Stack key={agentRenderKeys[index]} gap="xs">
            <Row justify="between" align="center">
              <Text weight="medium">{agent.title ?? agent.agent ?? 'Agent'}</Text>
              <Badge tone={stateTone(agent.state)}>{agent.state}</Badge>
            </Row>
            <Text muted size="xs">Observed working time: {formatObservedTime(elapsed)}</Text>
          </Stack>
        )
      }) : !isLoading && !errorMessage ? <Text muted>No agents in the focused workspace.</Text> : null}

      <Separator />
      <Heading level={3}>Recent agent sessions</Heading>
      {current?.historyError ? <Text tone="warning">{current.historyError}</Text> : null}
      {current?.truncated ? <Text tone="warning" size="xs">Showing the most recent 200 sessions. More history is available.</Text> : null}
      {current?.sessions.length ? current.sessions.map((session, index) => (
        <Stack key={sessionRenderKeys[index]} gap="xs">
          <Row justify="between" align="center">
            <Text weight="medium" truncate>{session.title || 'Untitled session'}</Text>
            {session.running ? <Badge tone="success">Running</Badge> : null}
          </Row>
          <Text muted size="xs">{session.agent}{session.branch ? ` · ${session.branch}` : ''}</Text>
          <Text size="xs">{session.totalTokens.toLocaleString()} tokens · {session.messageCount.toLocaleString()} messages · {formatDuration(sessionDuration(session, now))}</Text>
          <Text muted size="xs">Updated {new Date(session.updatedAt).toLocaleString()}</Text>
        </Stack>
      )) : current && !current.historyError ? <Text muted>No recent agent sessions.</Text> : null}

      <Separator />
      <Text muted size="xs">Orca does not expose live generation throughput, TTFT, cache usage, or per-step and per-model telemetry. These are not shown. Session history excludes Antigravity IDE conversations and subagent transcripts.</Text>
    </Stack>
  )
}
