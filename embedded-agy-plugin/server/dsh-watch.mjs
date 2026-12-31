#!/usr/bin/env node
/**
 * Event-driven live feed watcher for DeepSeek Harness (dsh-live-feed.jsonl).
 *
 * Polls the live feed and exits 0 with a single JSON summary as soon as:
 * - tool_error: any new post_tool has ok === false
 * - checkin_or_abort: any new event is checkin_triggered / abort / gate_deny
 * - milestone: mutatingCount >= every OR totalPostTools >= every * 2
 * - timeout: elapsed >= timeout * 1000
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function parseArgs(argv) {
  const opts = {
    session: '',
    timeoutSec: 120,
    every: 3,
    since: '',
    pollMs: 1000,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = argv[i + 1]
    if (arg === '--session' && next !== undefined) { opts.session = String(next).trim(); i += 1 }
    else if (arg === '--timeout' && next !== undefined) { opts.timeoutSec = Math.max(1, Number(next) || 120); i += 1 }
    else if (arg === '--every' && next !== undefined) { opts.every = Math.max(1, Math.floor(Number(next) || 3)); i += 1 }
    else if (arg === '--since' && next !== undefined) { opts.since = String(next).trim(); i += 1 }
    else if (arg === '--poll-ms' && next !== undefined) { opts.pollMs = Math.max(200, Math.floor(Number(next) || 1000)); i += 1 }
  }
  return opts
}

function liveFeedPath() {
  const configured = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : ''
  const home = configured || path.join(os.homedir(), '.dsh')
  return path.join(home, 'plugins', 'minimax-quota', 'dsh-live-feed.jsonl')
}

function readAllEvents(filePath) {
  let text = ''
  try {
    text = fs.readFileSync(filePath, 'utf8')
  } catch {
    return []
  }
  const events = []
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    try {
      const ev = JSON.parse(line)
      if (ev && typeof ev === 'object') events.push(ev)
    } catch {
      // Ignore partial/malformed line during concurrent append
    }
  }
  return events
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const feedFile = liveFeedPath()
  const startedAt = Date.now()
  const deadline = startedAt + opts.timeoutSec * 1000

  let cursorTs = opts.since
  if (!cursorTs) {
    const existing = readAllEvents(feedFile)
    let latest = ''
    for (const ev of existing) {
      if (typeof ev.ts === 'string' && ev.ts > latest) latest = ev.ts
    }
    cursorTs = latest || new Date(startedAt).toISOString()
  }

  let latestTs = cursorTs
  const seenKeys = new Set()
  const collected = []
  const sessionIds = new Set()
  let mutatingCount = 0
  let totalPostTools = 0
  let errorCount = 0

  function finish(reason) {
    const output = {
      reason,
      cursorTs,
      latestTs,
      elapsedMs: Date.now() - startedAt,
      sessionIds: Array.from(sessionIds),
      mutatingCount,
      totalPostTools,
      errorCount,
      events: collected.slice(-40),
    }
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
    process.exit(0)
  }

  while (true) {
    const all = readAllEvents(feedFile)
    let triggerReason = ''

    for (const ev of all) {
      if (!ev.ts || ev.ts <= cursorTs) continue
      if (opts.session && ev.sessionId !== opts.session) continue
      const dedupeKey = `${ev.ts}|${ev.event}|${ev.sessionId}|${ev.tool}|${ev.ok ?? ''}`
      if (seenKeys.has(dedupeKey)) continue
      seenKeys.add(dedupeKey)

      if (ev.ts > latestTs) latestTs = ev.ts
      if (ev.sessionId) sessionIds.add(ev.sessionId)
      collected.push(ev)

      if (ev.event === 'post_tool') {
        totalPostTools += 1
        if (ev.isMutating) mutatingCount += 1
        if (ev.ok === false) {
          errorCount += 1
          triggerReason = 'tool_error'
        }
      } else if (ev.event === 'checkin_triggered' || ev.event === 'abort' || ev.event === 'gate_deny') {
        if (!triggerReason) triggerReason = 'checkin_or_abort'
      }
    }

    if (triggerReason) {
      finish(triggerReason)
      return
    }
    if (mutatingCount >= opts.every || totalPostTools >= opts.every * 2) {
      finish('milestone')
      return
    }
    if (Date.now() >= deadline) {
      finish('timeout')
      return
    }

    await sleep(Math.min(opts.pollMs, Math.max(50, deadline - Date.now())))
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack || err.message : String(err)}\n`)
  process.exit(1)
})
