---
name: dsh-commander
description: Direct DSH (DeepSeek Harness) session mirroring, live tool-by-tool feed monitoring, and universal real-time commander steering via the dsh-bridge MCP App, MCP server, and dsh-watch.mjs. Use when the user asks to open the DSH live mirror UI, inspect DSH session logs, watch live DSH execution progress, or send live steering, check-in, or abort directives to any running DSH session.
---

# DSH Commander (`dsh-bridge` v1.2.0)

Use the `dsh-bridge` MCP App, MCP tools, and live watcher script to mirror and monitor DeepSeek Harness (DSH) in real time and actively steer **any** running DSH session (both commander and ordinary non-commander sessions).

## Interactive Mirror UI (MCP App)

- **Left sidebar (full-page)**: `DSH 会话镜像`
- **Right side pane (`+` menu)**: `DSH 实时镜像`
- **Model tool**: `dsh_open_mirror` (opens the live mirror UI directly with optional `session_id` / `limit`)

The mirror panel auto-refreshes every 2.5s (with Pause/Resume toggle), displays all historical + active DSH sessions, live tool-by-tool events from `dsh-live-feed.jsonl`, and provides inline steering, check-in, abort, and send-to-chat controls.

## Available MCP Tools (8)

1. `dsh_open_mirror` — Open the interactive real-time DSH Session Mirror UI (`session_id`, `limit`).
2. `dsh_list_sessions` — List DSH sessions across workspaces (`limit`, `keyword`, `include_internal`, `only_commander`). Internal `mnemon-*` sessions are excluded by default.
3. `dsh_read_session` — Read the compressed `session.v4.jsonl.zstd` timeline of a session (`session_id`, `tail`, `offset`, `include_tools`, `include_reasoning`, `max_chars_per_item`).
4. `dsh_read_live_feed` — Read the real-time tool-by-tool feed `dsh-live-feed.jsonl` across all DSH sessions (`limit`, `session_id`, `only_errors`, `since_ts`).
5. `dsh_get_live_status` — Inspect live `antigravity-commander` session states, pending items in `antigravity-steer-queue.json`, loaded plugin marker, `liveFeedSummary`, and recent bridge jobs.
6. `dsh_steer_session` — Enqueue a real-time steering directive for **any** running DSH session:
   - `mode: "adjust"` (default): DSH reads the adjustment on its next tool hook (all sessions) or model turn (commander sessions).
   - `mode: "require_checkin"`: Forces a commander session to pause before its next mutating/business tool and report progress back via `antigravity_send`.
   - `block_next_tool: true`: Blocks the very next tool call immediately and returns the directive as the denial reason (works on all sessions).
   - `session_id`: exact session ID, `"active"` (default — most recent active commander session, falling back to last observed session), or `"*"`.
7. `dsh_abort_session` — Enqueue a high-priority abort directive to stop any target DSH session before its next tool call.
8. `dsh_clear_steer_queue` — Mark pending steer/abort items as cleared (all or for a specific `session_id`).

## Live Watch & Course-Correction Loop

When the user asks Antigravity to actively watch and steer DSH while it works:

1. Call `dsh_get_live_status` (or `dsh_read_live_feed`) to inspect the current state and note `latestTs` as your starting cursor.
2. Launch `dsh-watch.mjs` in the background using `run_command` (`WaitMsBeforeAsync: 500`, `NotificationTimeoutSeconds: 180`):
   ```powershell
   & "C:\Users\Admin（无密码）\AppData\Local\Programs\DeepSeek Harness\resources\runtime\primary-runtime\dependencies\node\bin\node.exe" `
     "C:\Users\Admin（无密码）\.gemini\config\plugins\dsh-bridge\server\dsh-watch.mjs" `
     --timeout 120 --every 3 --since "<latestTs>"
   ```
   (Add `--session <sessionId>` to focus on one session.)
3. The watcher exits automatically and wakes you up with structured JSON on:
   - `tool_error` (any tool failure — immediate wake-up)
   - `checkin_or_abort` (`checkin_triggered`, `abort`, or `gate_deny`)
   - `milestone` (every N mutating tools or 2N total tools)
   - `timeout`
4. On wake-up: review `events` (and call `dsh_read_session` if deeper context is needed). If DSH is drifting or stuck, immediately call `dsh_steer_session` (use `block_next_tool: true` to halt a wrong action immediately) or `dsh_abort_session`.
5. If work is still ongoing, re-arm `dsh-watch.mjs` with `--since "<returned.latestTs>"` and repeat until finished.
