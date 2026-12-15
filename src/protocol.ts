export {}

declare module 'orca' {
  interface PluginRequests {
    'usage.snapshot': { input?: { refresh?: boolean }; output: UsageSnapshot }
  }
  interface PluginPanelEvents {
    'usage.changed': { changedAt: number }
  }
}

export type AgentUsage = {
  key: string
  title: string | null
  agent: string | null
  state: 'working' | 'blocked' | 'waiting' | 'done'
  sessionId: string | null
  observedMs: number
  activeSince: number | null
}

export type HistorySession = {
  sessionId: string
  agent: string
  title: string
  branch: string | null
  createdAt: number | null
  updatedAt: number
  messageCount: number
  totalTokens: number
  running: boolean
}

export type UsageSnapshot = {
  agents: AgentUsage[]
  sessions: HistorySession[]
  truncated: boolean
  historyError: string | null
  sampledAt: number
}
