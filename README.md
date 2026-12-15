# Session Usage for Orca

An Orca components panel showing the focused workspace's agent states, working time observed by this plugin, and recent agent session totals exposed by Orca's public plugin API.

## What the panel shows

- **Observed working time** is the sum of durations between observed `working` and subsequent non-working status events. When the plugin starts or reloads during an already-working interval, tracking resumes from that observation time; time before it is not inferred. The live display adds the current observed interval while the panel is open.
- **Session duration** is `updatedAt - createdAt` for a completed session and `now - createdAt` for a running session. Missing or invalid timestamps are shown as unavailable. This wall-clock span includes idle and tool time.
- **Tokens** and **messages** are the `totalTokens` and `messageCount` values returned for each historical session. No rate is derived from them.
- The history call requests up to 200 sessions and reports when Orca says the result is truncated.

The focused workspace's current agents come from `agents.list`; status changes are tracked from `agent.status.changed`. Interval data is stored only in this plugin's private storage. It is bounded to 200 agent records, starts collecting only while the plugin is enabled, and is not a complete session history. Orca session history leaves out Antigravity IDE conversations and subagent transcripts; the plugin does not access conversations or file paths.

Orca's public API does not expose live generation throughput, model request/first-token timestamps, cache usage, or per-step/model token telemetry. The panel therefore shows no TPS, tok/s, TTFT, cache hit rate, generation speed, or per-model rates. Any full-session token average would combine idle and tool time and is intentionally omitted.

## Permissions and privacy

- `agent:read` reads focused workspace agent state and receives `agent.status.changed` events.
- `history:read` reads Orca's recent agent session metadata and aggregate token/message counts.
- `storage:own` stores the plugin's observed interval bookkeeping so it survives worker idle and plugin reloads.

The plugin makes no network calls and does not access Orca internal databases, terminals, or transcripts. Session history freshness is updated when the panel opens, when Refresh is pressed, and when a status event arrives; the running clock refreshes while the panel is visible.

## Errors and fallback

The panel shows errors inline instead of staying on the loading state:

- A failed panel request or worker error is shown in the panel with a clear message and the Refresh button to retry; permission errors keep their specific message.
- An invalid snapshot response is shown as a visible error with Refresh available.
- A snapshot `historyError` from Orca is shown in the Recent agent sessions section, while any sessions already returned remain visible.
- If an individual agent or session entry has malformed data, that entry is replaced by a visible error row instead of breaking the whole panel.
- Duplicate agent keys or duplicate session IDs are deduplicated by the worker and disambiguated by the panel so rendering cannot fail on duplicate keys.

## Offline validation and tests

From this directory:

```sh
orca plugin validate E:/dev/orca-tps-plugin --json
orca plugin check . --json
orca plugin test .
npx tsc -p .
```

These commands validate and execute the plugin locally against Orca's test host. `orca plugin check` is unsandboxed, as documented by Orca.

## Install from GitHub

Install the plugin from its public repository, then review its requested `trusted-worker` execution and three capabilities:

```sh
orca plugin install blinkspark/orca-tps-plugin
```

Repository: https://github.com/blinkspark/orca-tps-plugin

## Load locally for development

To try the panel from this directory, add it under **Settings → Plugins → Development folders**, review its requested trusted-worker execution and three capabilities, then enable it.
