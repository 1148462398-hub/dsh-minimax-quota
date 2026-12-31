#!/usr/bin/env node
/**
 * DSH Bridge MCP Server (v1.2.0, zero runtime dependencies).
 *
 * Exposes DeepSeek Harness (DSH) session reading, live tool-by-tool feed
 * observation, universal real-time steering/abort controls, and a self-contained
 * MCP App UI (`ui://dsh-bridge/mirror.html`) to Antigravity over stdio JSON-RPC 2.0.
 *
 * Never write logs to stdout; stdout is reserved strictly for JSON-RPC frames.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SERVER_NAME = 'dsh-bridge'
const SERVER_VERSION = '1.2.0'
const SUPPORTED_PROTOCOLS = new Set(['2024-11-05', '2025-06-18'])
const DEFAULT_PROTOCOL = '2025-06-18'
const MAX_LINE_BYTES = 2 * 1024 * 1024
const MAX_CONSUMED_HISTORY = 50
const TITLE_CACHE_MAX = 500
const ACTIVE_PHASES = new Set(['participated', 'expected', 'sent', 'approved_dsh', 'awaiting_confirm'])

const MIRROR_URI = 'ui://dsh-bridge/mirror.html'
const MIRROR_MIME = 'text/html;profile=mcp-app'
const TITLE_CACHE = new Map()

function getMirrorHtmlPath() {
  const override = typeof process.env.DSH_MIRROR_HTML === 'string' && process.env.DSH_MIRROR_HTML.trim()
    ? process.env.DSH_MIRROR_HTML.trim()
    : ''
  return override || path.resolve(__dirname, '..', 'ui', 'mirror.html')
}

function getDshHome() {
  const configured = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : ''
  return configured || path.join(os.homedir(), '.dsh')
}

function getPaths() {
  const home = getDshHome()
  return {
    home,
    sessionsDir: path.join(home, 'sessions'),
    commanderStateFile: path.join(home, 'plugins', 'minimax-quota', 'antigravity-commander-state.json'),
    commanderLoadedFile: path.join(home, 'plugins', 'minimax-quota', 'antigravity-commander-loaded.json'),
    steerQueueFile: path.join(home, 'plugins', 'minimax-quota', 'antigravity-steer-queue.json'),
    liveFeedFile: path.join(home, 'plugins', 'minimax-quota', 'dsh-live-feed.jsonl'),
    bridgeStateFile: path.join(home, 'antigravity-bridge', 'state.json'),
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const text = `${JSON.stringify(data, null, 2)}\n`
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmpPath, text, 'utf8')
    try {
      fs.renameSync(tmpPath, filePath)
      return
    } catch {
      fs.writeFileSync(filePath, text, 'utf8')
      try { fs.unlinkSync(tmpPath) } catch {}
      return
    }
  } catch {
    try { fs.unlinkSync(tmpPath) } catch {}
    fs.writeFileSync(filePath, text, 'utf8')
  }
}

function truncateText(value, maxChars = 1200) {
  const str = typeof value === 'string' ? value : value == null ? '' : String(value)
  if (maxChars <= 0 || str.length <= maxChars) return str
  return `${str.slice(0, maxChars)}… [truncated ${str.length - maxChars} chars]`
}

function extractTextBlocks(content, includeReasoning = false) {
  if (typeof content === 'string') return { text: content, reasoning: '' }
  if (!Array.isArray(content)) return { text: '', reasoning: '' }
  const textParts = []
  const reasoningParts = []
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text)
    } else if (block.type === 'reasoning' && includeReasoning && typeof block.text === 'string') {
      reasoningParts.push(block.text)
    } else if (block.type === 'image') {
      textParts.push('[image]')
    }
  }
  return {
    text: textParts.join('\n').trim(),
    reasoning: reasoningParts.join('\n').trim(),
  }
}

function loadCommanderState() {
  const raw = readJsonSafe(getPaths().commanderStateFile, { version: 1, sessions: {} })
  return raw && typeof raw === 'object' && raw.sessions && typeof raw.sessions === 'object'
    ? raw
    : { version: 1, sessions: {} }
}

function loadSteerQueue() {
  const raw = readJsonSafe(getPaths().steerQueueFile, { version: 1, items: [] })
  const items = raw && typeof raw === 'object' && Array.isArray(raw.items) ? raw.items : []
  return { version: 1, updatedAt: raw?.updatedAt || '', items }
}

function saveSteerQueue(queue) {
  const pending = []
  const settled = []
  for (const item of Array.isArray(queue.items) ? queue.items : []) {
    if (!item || typeof item !== 'object') continue
    if (item.status === 'pending') pending.push(item)
    else settled.push(item)
  }
  const trimmedSettled = settled.slice(-MAX_CONSUMED_HISTORY)
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: [...trimmedSettled, ...pending],
  }
  writeJsonAtomic(getPaths().steerQueueFile, payload)
  return payload
}

function readLiveFeed({ limit = 40, sessionId = '', onlyErrors = false, sinceTs = '' } = {}) {
  const { liveFeedFile } = getPaths()
  let text = ''
  try {
    text = fs.readFileSync(liveFeedFile, 'utf8')
  } catch {
    return {
      liveFeedFile,
      totalLines: 0,
      returnedCount: 0,
      latestTs: '',
      activeSessionIds: [],
      events: [],
    }
  }
  const lines = text.split(/\r?\n/).filter(Boolean)
  const parsed = []
  const sessionIds = new Set()
  let latestTs = ''
  for (const line of lines) {
    try {
      const ev = JSON.parse(line)
      if (!ev || typeof ev !== 'object') continue
      if (typeof ev.ts === 'string' && ev.ts > latestTs) latestTs = ev.ts
      if (ev.sessionId) sessionIds.add(ev.sessionId)
      if (sessionId && ev.sessionId !== sessionId) continue
      if (sinceTs && (!ev.ts || ev.ts <= sinceTs)) continue
      if (onlyErrors) {
        const isErr = (ev.event === 'post_tool' && ev.ok === false) || ev.event === 'gate_deny' || ev.event === 'abort'
        if (!isErr) continue
      }
      parsed.push(ev)
    } catch {
      // Skip malformed line if writer is mid-append
    }
  }
  const cappedLimit = Math.max(1, Math.min(200, Number(limit) || 40))
  const events = parsed.slice(-cappedLimit)
  return {
    liveFeedFile,
    totalLines: lines.length,
    returnedCount: events.length,
    latestTs,
    activeSessionIds: Array.from(sessionIds).slice(-20),
    events,
  }
}

function scanSessionFiles() {
  const { sessionsDir } = getPaths()
  const results = []
  let workspaceEntries = []
  try {
    workspaceEntries = fs.readdirSync(sessionsDir, { withFileTypes: true })
  } catch {
    return results
  }
  for (const ws of workspaceEntries) {
    if (!ws.isDirectory()) continue
    const wsPath = path.join(sessionsDir, ws.name)
    let sessionEntries = []
    try {
      sessionEntries = fs.readdirSync(wsPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of sessionEntries) {
      if (!entry.isDirectory()) continue
      const filePath = path.join(wsPath, entry.name, 'session.v4.jsonl.zstd')
      try {
        const stat = fs.statSync(filePath)
        results.push({
          sessionId: entry.name,
          workspaceSlug: ws.name,
          filePath,
          mtimeMs: stat.mtimeMs,
          updatedAt: new Date(stat.mtimeMs).toISOString(),
          sizeBytes: stat.size,
        })
      } catch {
        continue
      }
    }
  }
  results.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return results
}

function readSessionEvents(filePath) {
  const compressed = fs.readFileSync(filePath)
  const text = zlib.zstdDecompressSync(compressed).toString('utf8')
  const lines = text.split(/\r?\n/)
  const events = []
  for (const line of lines) {
    if (!line) continue
    try {
      events.push(JSON.parse(line))
    } catch {
      // Skip malformed line if file is mid-flush
    }
  }
  return events
}

function extractSessionMetaFromEvents(events, fallbackId = '') {
  let header = {
    id: fallbackId,
    cwd: '',
    createdAt: '',
    agentPreset: '',
  }
  let title = ''
  let firstUserText = ''
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue
    if (ev.type === 'session') {
      header = {
        id: ev.id || fallbackId,
        cwd: ev.cwd || '',
        createdAt: ev.createdAt ? new Date(ev.createdAt).toISOString() : '',
        agentPreset: ev.agentPreset || '',
      }
    } else if (ev.type === 'session/title' && typeof ev.data?.title === 'string' && ev.data.title.trim()) {
      title = ev.data.title.trim()
    } else if (!firstUserText && ev.type === 'user/message' && ev.data?.source?.kind === 'user') {
      const extracted = extractTextBlocks(ev.data.content, false).text
      if (extracted) firstUserText = extracted.replace(/\s+/g, ' ').slice(0, 80)
    }
  }
  return { header, title: title || firstUserText || '(untitled)' }
}

function extractQuickTitle(entry) {
  const cached = TITLE_CACHE.get(entry.filePath)
  if (cached && cached.mtimeMs === entry.mtimeMs && cached.sizeBytes === entry.sizeBytes) {
    return cached.title
  }
  let title = '(unreadable)'
  try {
    const events = readSessionEvents(entry.filePath)
    title = extractSessionMetaFromEvents(events, entry.sessionId).title
  } catch {
    title = '(unreadable)'
  }
  if (TITLE_CACHE.size >= TITLE_CACHE_MAX) {
    const firstKey = TITLE_CACHE.keys().next().value
    if (firstKey) TITLE_CACHE.delete(firstKey)
  }
  TITLE_CACHE.set(entry.filePath, {
    mtimeMs: entry.mtimeMs,
    sizeBytes: entry.sizeBytes,
    title,
  })
  return title
}

function parseTimelineItems(events, options = {}) {
  const includeTools = options.includeTools !== false
  const includeReasoning = Boolean(options.includeReasoning)
  const maxChars = Number.isFinite(options.maxChars) ? Math.max(100, Math.min(20000, options.maxChars)) : 1200
  const items = []

  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue
    const t = ev.type
    const time = typeof ev.time === 'number' ? new Date(ev.time).toISOString() : ''
    const data = ev.data || {}

    if (t === 'turn/start') {
      items.push({ seq: ev.seq, time, type: 'turn/start', turn: data.turn })
    } else if (t === 'turn/end') {
      items.push({ seq: ev.seq, time, type: 'turn/end', turn: data.turn, reason: data.reason || '' })
    } else if (t === 'user/message') {
      const sourceKind = data.source?.kind || ''
      const { text } = extractTextBlocks(data.content, false)
      if (!text) continue
      items.push({
        seq: ev.seq,
        time,
        type: 'user/message',
        sourceKind,
        text: truncateText(text, maxChars),
      })
    } else if (t === 'assistant/message') {
      const msg = data.message || data
      const { text, reasoning } = extractTextBlocks(msg.content, includeReasoning)
      if (!text && !reasoning) continue
      const item = {
        seq: ev.seq,
        time,
        type: 'assistant/message',
        turn: data.turn,
        step: data.step,
      }
      if (text) item.text = truncateText(text, maxChars)
      if (includeReasoning && reasoning) item.reasoning = truncateText(reasoning, maxChars)
      items.push(item)
    } else if (t === 'tool/call' && includeTools) {
      const argsStr = typeof data.arguments === 'string'
        ? data.arguments
        : data.arguments != null
          ? JSON.stringify(data.arguments)
          : ''
      items.push({
        seq: ev.seq,
        time,
        type: 'tool/call',
        turn: data.turn,
        step: data.step,
        name: data.name || '',
        callId: data.callId || '',
        arguments: truncateText(argsStr, maxChars),
      })
    } else if (t === 'tool/result' && includeTools) {
      const msg = data.message || {}
      const { text } = extractTextBlocks(msg.content, false)
      items.push({
        seq: ev.seq,
        time,
        type: 'tool/result',
        turn: data.turn,
        step: data.step,
        toolCallId: msg.toolCallId || msg.source?.callId || '',
        isError: Boolean(data.isError || msg.isError),
        text: truncateText(text, maxChars),
      })
    } else if (t === 'deliverables/presented') {
      items.push({
        seq: ev.seq,
        time,
        type: 'deliverables/presented',
        data: truncateText(JSON.stringify(data), maxChars),
      })
    } else if (t === 'workspace/changes') {
      items.push({
        seq: ev.seq,
        time,
        type: 'workspace/changes',
        data: truncateText(JSON.stringify(data), maxChars),
      })
    }
  }
  return items
}

function summarizeBridgeJobs(sessionFilter = '') {
  const raw = readJsonSafe(getPaths().bridgeStateFile, null)
  if (!raw || typeof raw !== 'object' || !raw.jobs) return []
  const list = Array.isArray(raw.jobs) ? raw.jobs : Object.values(raw.jobs)
  const normalized = list
    .filter((job) => job && typeof job === 'object')
    .filter((job) => !sessionFilter || job.ownerAgentId === sessionFilter)
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')))
    .slice(0, 10)

  return normalized.map((job) => ({
    jobId: job.jobId || '',
    ownerAgentId: job.ownerAgentId || '',
    conversationId: job.conversationId || '',
    status: job.status || '',
    phase: job.phase || '',
    model: job.effective?.model || job.requested?.model || '',
    effort: job.effective?.effort || job.requested?.effort || '',
    title: job.title || '',
    permissionPending: Boolean(job.permissionPending),
    code: job.code || '',
    message: job.message ? truncateText(job.message, 200) : '',
    sessionBindingAction: job.sessionBinding?.action || '',
    sessionTurnCount: job.sessionBinding?.turnCount ?? null,
    replyPreview: job.reply?.text ? truncateText(job.reply.text, 240) : '',
    updatedAt: job.updatedAt || job.createdAt || '',
  }))
}

function formatCommanderSummary(state) {
  if (!state || typeof state !== 'object') return null
  return {
    sessionId: state.sessionId || '',
    phase: state.phase || 'idle',
    reason: state.reason || '',
    commanderModel: state.commanderModel || '',
    commanderName: state.commanderName || '',
    executor: state.executor || null,
    execSteps: Number(state.execSteps) || 0,
    totalToolsSinceSync: Number(state.totalToolsSinceSync) || 0,
    consecutiveErrors: Number(state.consecutiveErrors) || 0,
    checkinCount: Number(state.checkinCount) || 0,
    needsCheckin: Boolean(state.needsCheckin),
    checkinReason: state.checkinReason || '',
    steerCount: Number(state.steerCount) || 0,
    updatedAt: state.updatedAt || '',
    since: state.since || '',
    recentTools: Array.isArray(state.recentTools) ? state.recentTools.slice(-8) : [],
    recentHistory: Array.isArray(state.history) ? state.history.slice(-10) : [],
  }
}

function handleListSessions(args = {}) {
  const limit = Math.max(1, Math.min(100, Number(args.limit) || 20))
  const keyword = typeof args.keyword === 'string' ? args.keyword.trim().toLowerCase() : ''
  const includeInternal = Boolean(args.include_internal)
  const onlyCommander = Boolean(args.only_commander)

  const all = scanSessionFiles()
  const commanderSessions = loadCommanderState().sessions

  const filtered = all.filter((entry) => {
    if (!includeInternal && entry.sessionId.startsWith('mnemon-')) return false
    if (onlyCommander && !commanderSessions[entry.sessionId]) return false
    return true
  })

  const sessions = []
  const maxKeywordScan = keyword ? Math.min(filtered.length, 150) : filtered.length

  for (let i = 0; i < filtered.length && sessions.length < limit; i += 1) {
    if (keyword && i >= maxKeywordScan) break
    const entry = filtered[i]
    const cmd = commanderSessions[entry.sessionId] || null
    const idMatch = !keyword || entry.sessionId.toLowerCase().includes(keyword) || entry.workspaceSlug.toLowerCase().includes(keyword)
    const cmdMatch = cmd && keyword && (
      String(cmd.commanderModel || '').toLowerCase().includes(keyword) ||
      String(cmd.phase || '').toLowerCase().includes(keyword) ||
      String(cmd.reason || '').toLowerCase().includes(keyword)
    )

    const title = extractQuickTitle(entry)
    if (keyword && !idMatch && !cmdMatch && !title.toLowerCase().includes(keyword)) {
      continue
    }

    sessions.push({
      sessionId: entry.sessionId,
      workspaceSlug: entry.workspaceSlug,
      title,
      updatedAt: entry.updatedAt,
      sizeBytes: entry.sizeBytes,
      commanderPhase: cmd ? (cmd.phase || 'idle') : null,
      commanderModel: cmd ? (cmd.commanderModel || '') : null,
      execSteps: cmd ? (Number(cmd.execSteps) || 0) : null,
      needsCheckin: cmd ? Boolean(cmd.needsCheckin) : false,
    })
  }

  return {
    dshHome: getDshHome(),
    totalSessions: all.length,
    filteredCount: filtered.length,
    returnedCount: sessions.length,
    sessions,
  }
}

function handleReadSession(args = {}) {
  const targetId = typeof args.session_id === 'string' ? args.session_id.trim() : ''
  if (!targetId) throw new Error('session_id is required')

  const all = scanSessionFiles()
  let match = all.find((item) => item.sessionId === targetId)
  if (!match) {
    const prefixes = all.filter((item) => item.sessionId.startsWith(targetId))
    if (prefixes.length === 1) {
      match = prefixes[0]
    } else if (prefixes.length > 1) {
      throw new Error(`Ambiguous session_id prefix "${targetId}" (${prefixes.length} matches). Provide full ID.`)
    }
  }
  if (!match) throw new Error(`Session not found: ${targetId}`)

  const events = readSessionEvents(match.filePath)
  const { header, title } = extractSessionMetaFromEvents(events, match.sessionId)
  const timeline = parseTimelineItems(events, {
    includeTools: args.include_tools !== false,
    includeReasoning: Boolean(args.include_reasoning),
    maxChars: Number(args.max_chars_per_item) || 1200,
  })

  const totalItems = timeline.length
  const hasOffset = args.offset !== undefined && args.offset !== null && Number.isFinite(Number(args.offset))
  const tail = Math.max(1, Math.min(200, Number(args.tail) || 40))

  let start = 0
  let end = totalItems
  if (hasOffset) {
    start = Math.max(0, Math.min(totalItems, Math.floor(Number(args.offset))))
    end = Math.min(totalItems, start + tail)
  } else {
    start = Math.max(0, totalItems - tail)
    end = totalItems
  }

  const commanderState = loadCommanderState().sessions[match.sessionId] || null

  return {
    session: {
      ...header,
      workspaceSlug: match.workspaceSlug,
      title,
      updatedAt: match.updatedAt,
      sizeBytes: match.sizeBytes,
    },
    totalEvents: events.length,
    totalItems,
    returnedRange: { start, end, count: Math.max(0, end - start) },
    commanderState: formatCommanderSummary(commanderState),
    items: timeline.slice(start, end),
  }
}

function handleReadLiveFeed(args = {}) {
  return readLiveFeed({
    limit: args.limit,
    sessionId: typeof args.session_id === 'string' ? args.session_id.trim() : '',
    onlyErrors: Boolean(args.only_errors),
    sinceTs: typeof args.since_ts === 'string' ? args.since_ts.trim() : '',
  })
}

function handleGetLiveStatus(args = {}) {
  const sessionFilter = typeof args.session_id === 'string' ? args.session_id.trim() : ''
  const paths = getPaths()
  const commanderLoaded = readJsonSafe(paths.commanderLoadedFile, null)
  const commanderState = loadCommanderState()
  const queue = loadSteerQueue()
  const feed = readLiveFeed({ limit: 10, sessionId: sessionFilter })

  let sessionsList = Object.values(commanderState.sessions)
    .filter((s) => s && typeof s === 'object')
    .filter((s) => !sessionFilter || s.sessionId === sessionFilter)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .map(formatCommanderSummary)

  if (!sessionFilter) {
    const active = sessionsList.filter((s) => ACTIVE_PHASES.has(s.phase))
    const others = sessionsList.filter((s) => !ACTIVE_PHASES.has(s.phase)).slice(0, 5)
    sessionsList = [...active, ...others]
  }

  const pendingSteerQueue = queue.items.filter((item) => {
    if (!item || item.status !== 'pending') return false
    if (!sessionFilter) return true
    return item.sessionId === sessionFilter || item.sessionId === '*' || item.sessionId === 'active'
  })

  return {
    dshHome: paths.home,
    commanderLoaded,
    commanderStateUpdatedAt: commanderState.updatedAt || '',
    activeSessions: sessionsList,
    pendingSteerQueue,
    liveFeedSummary: {
      latestTs: feed.latestTs,
      recentSessionIds: feed.activeSessionIds,
      recentEvents: feed.events,
    },
    recentBridgeJobs: summarizeBridgeJobs(sessionFilter),
  }
}

function handleSteerSession(args = {}) {
  const directive = typeof args.directive === 'string' ? args.directive.trim() : ''
  if (!directive) throw new Error('directive is required and must be non-empty')

  const sessionId = typeof args.session_id === 'string' && args.session_id.trim()
    ? args.session_id.trim()
    : 'active'
  const mode = args.mode === 'require_checkin' ? 'require_checkin' : 'adjust'
  const blockNextTool = Boolean(args.block_next_tool)
  const source = typeof args.source === 'string' && args.source.trim()
    ? args.source.trim()
    : 'antigravity-mcp'

  const queue = loadSteerQueue()
  const entry = {
    id: `steer-${crypto.randomUUID()}`,
    sessionId,
    type: mode === 'require_checkin' ? 'checkin' : 'steer',
    blockNextTool,
    directive,
    source,
    createdAt: new Date().toISOString(),
    status: 'pending',
  }
  queue.items.push(entry)
  saveSteerQueue(queue)

  return {
    ok: true,
    queued: entry,
    note: blockNextTool
      ? 'Queued with blockNextTool=true: DSH will block the next business tool call (commander or ordinary session) and immediately receive this directive.'
      : mode === 'require_checkin'
        ? 'Queued as require_checkin: DSH commander session will pause before its next business tool and send a progress report via antigravity_send.'
        : 'Queued for live injection: DSH will consume this directive on its next tool hook (all sessions) or model turn (commander sessions).',
  }
}

function handleAbortSession(args = {}) {
  const reason = typeof args.reason === 'string' ? args.reason.trim() : ''
  if (!reason) throw new Error('reason is required and must be non-empty')

  const sessionId = typeof args.session_id === 'string' && args.session_id.trim()
    ? args.session_id.trim()
    : 'active'

  const queue = loadSteerQueue()
  const entry = {
    id: `abort-${crypto.randomUUID()}`,
    sessionId,
    type: 'abort',
    blockNextTool: true,
    directive: reason,
    source: 'antigravity-mcp',
    createdAt: new Date().toISOString(),
    status: 'pending',
  }
  queue.items.push(entry)
  saveSteerQueue(queue)

  return {
    ok: true,
    queued: entry,
    note: 'Abort directive queued: DSH will deny the next tool call on the target session (commander or ordinary) and mark it cancelled.',
  }
}

function handleClearSteerQueue(args = {}) {
  const sessionId = typeof args.session_id === 'string' ? args.session_id.trim() : ''
  const queue = loadSteerQueue()
  const now = new Date().toISOString()
  let clearedCount = 0

  for (const item of queue.items) {
    if (!item || item.status !== 'pending') continue
    if (!sessionId || item.sessionId === sessionId) {
      item.status = 'cleared'
      item.clearedAt = now
      clearedCount += 1
    }
  }
  saveSteerQueue(queue)

  return {
    ok: true,
    sessionFilter: sessionId || '(all)',
    clearedCount,
  }
}

function handleOpenMirror(args = {}) {
  const limit = Math.max(1, Math.min(50, Number(args.limit) || 25))
  const listData = handleListSessions({ limit })
  const liveStatus = handleGetLiveStatus({})
  const requestedId = typeof args.session_id === 'string' ? args.session_id.trim() : ''
  const selectedSessionId = requestedId || (listData.sessions[0]?.sessionId || '')

  return {
    dshHome: listData.dshHome,
    totalSessions: listData.totalSessions,
    selectedSessionId,
    sessions: listData.sessions,
    liveStatus,
  }
}

const TOOLS = [
  {
    name: 'dsh_list_sessions',
    description: 'List DeepSeek Harness (DSH) sessions across all workspaces, including title, last update time, size, and antigravity-commander status.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Maximum sessions to return (default 20, max 100).' },
        keyword: { type: 'string', description: 'Optional case-insensitive filter matching session ID, title, workspace, or commander model/phase.' },
        include_internal: { type: 'boolean', description: 'Include internal mnemon-* sessions (default false).' },
        only_commander: { type: 'boolean', description: 'Only return sessions tracked by antigravity-commander (default false).' },
      },
      additionalProperties: false,
    },
    handler: handleListSessions,
  },
  {
    name: 'dsh_read_session',
    description: 'Read a DSH session timeline from session.v4.jsonl.zstd, including user messages, assistant responses, optional tool calls/results, and commander state.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Exact DSH session ID (or unambiguous prefix).' },
        tail: { type: 'number', description: 'Number of timeline items to return (default 40, max 200).' },
        offset: { type: 'number', description: 'Optional 0-based start index; when provided, slices forward by tail instead of from the end.' },
        include_tools: { type: 'boolean', description: 'Include tool/call and tool/result entries (default true).' },
        include_reasoning: { type: 'boolean', description: 'Include assistant reasoning blocks (default false).' },
        max_chars_per_item: { type: 'number', description: 'Max characters per text/arguments field (default 1200).' },
      },
      required: ['session_id'],
      additionalProperties: false,
    },
    handler: handleReadSession,
  },
  {
    name: 'dsh_read_live_feed',
    description: 'Read the real-time tool-by-tool live feed (dsh-live-feed.jsonl) across all DSH sessions (commander and ordinary), with optional session, error, and timestamp filters.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Maximum recent events to return (default 40, max 200).' },
        session_id: { type: 'string', description: 'Optional DSH session ID filter.' },
        only_errors: { type: 'boolean', description: 'Only return tool errors, gate denials, and aborts (default false).' },
        since_ts: { type: 'string', description: 'Optional ISO timestamp cursor; only return events strictly newer than since_ts.' },
      },
      additionalProperties: false,
    },
    handler: handleReadLiveFeed,
  },
  {
    name: 'dsh_get_live_status',
    description: 'Inspect live antigravity-commander session states, loaded plugin marker, pending steer/abort queue items, liveFeedSummary, and recent antigravity-bridge jobs.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Optional DSH session ID filter.' },
      },
      additionalProperties: false,
    },
    handler: handleGetLiveStatus,
  },
  {
    name: 'dsh_steer_session',
    description: 'Send a real-time steering directive or check-in request to any running DSH session (commander or ordinary) via antigravity-steer-queue.json.',
    inputSchema: {
      type: 'object',
      properties: {
        directive: { type: 'string', description: 'Concrete instruction or adjustment for DSH.' },
        session_id: { type: 'string', description: 'Target DSH session ID, "active" (default, most recent active commander or observed session), or "*".' },
        mode: { type: 'string', enum: ['adjust', 'require_checkin'], description: 'Use "adjust" to inject instructions or "require_checkin" to force a commander session to report back via antigravity_send.' },
        block_next_tool: { type: 'boolean', description: 'If true, block the very next tool call and return the directive as the denial reason (default false).' },
        source: { type: 'string', description: 'Optional sender label (default "antigravity-mcp").' },
      },
      required: ['directive'],
      additionalProperties: false,
    },
    handler: handleSteerSession,
  },
  {
    name: 'dsh_abort_session',
    description: 'Queue an immediate abort directive to stop any running DSH session (commander or ordinary) before its next tool call.',
    inputSchema: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Reason why execution is being aborted.' },
        session_id: { type: 'string', description: 'Target DSH session ID, "active" (default), or "*".' },
      },
      required: ['reason'],
      additionalProperties: false,
    },
    handler: handleAbortSession,
  },
  {
    name: 'dsh_clear_steer_queue',
    description: 'Mark pending steer/checkin/abort queue items as cleared (all or for a specific session_id).',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Optional session_id filter; omit to clear all pending items.' },
      },
      additionalProperties: false,
    },
    handler: handleClearSteerQueue,
  },
  {
    name: 'dsh_open_mirror',
    description: 'Open the interactive real-time DSH Session Mirror UI in Antigravity (side pane, left sidebar, or inline) to browse all DSH sessions, watch live tool feeds, and steer/abort in real time.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Optional initial DSH session ID to focus.' },
        limit: { type: 'number', description: 'Optional initial session list size (default 25, max 50).' },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: MIRROR_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'DSH 实时镜像', hideFloatingComposer: true },
          { type: 'global', title: 'DSH 会话镜像' },
        ],
      },
    },
    handler: handleOpenMirror,
  },
]

const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]))

function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`)
}

function sendError(id, code, message) {
  sendMessage({
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message },
  })
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    sendError(msg && typeof msg === 'object' ? msg.id : null, -32600, 'Invalid Request')
    return
  }

  // Notifications must not receive a response.
  if (msg.method.startsWith('notifications/')) return
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id')
  const { id, method, params } = msg

  if (method === 'initialize') {
    const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : ''
    const protocolVersion = SUPPORTED_PROTOCOLS.has(requested) ? requested : DEFAULT_PROTOCOL
    if (!hasId) return
    sendMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      },
    })
    return
  }

  if (method === 'ping') {
    if (hasId) sendMessage({ jsonrpc: '2.0', id, result: {} })
    return
  }

  if (method === 'resources/list') {
    if (!hasId) return
    sendMessage({
      jsonrpc: '2.0',
      id,
      result: {
        resources: [
          {
            uri: MIRROR_URI,
            name: 'DSH 会话实时镜像',
            description: '实时镜像全部 DSH 会话时间线与工具执行流，并支持直接发送纠偏/中止指令。',
            mimeType: MIRROR_MIME,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      },
    })
    return
  }

  if (method === 'resources/read') {
    if (!hasId) return
    const uri = params && typeof params.uri === 'string' ? params.uri : ''
    if (uri !== MIRROR_URI) {
      sendError(id, -32002, `Resource not found: ${uri}`)
      return
    }
    try {
      const htmlPath = getMirrorHtmlPath()
      const html = fs.readFileSync(htmlPath, 'utf8')
      sendMessage({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: MIRROR_URI,
              mimeType: MIRROR_MIME,
              text: html,
            },
          ],
        },
      })
    } catch (err) {
      sendError(id, -32603, `Failed to read mirror UI: ${err instanceof Error ? err.message : String(err)}`)
    }
    return
  }

  if (method === 'tools/list') {
    if (!hasId) return
    sendMessage({
      jsonrpc: '2.0',
      id,
      result: {
        tools: TOOLS.map(({ name, description, inputSchema, _meta }) => (
          _meta ? { name, description, inputSchema, _meta } : { name, description, inputSchema }
        )),
      },
    })
    return
  }

  if (method === 'tools/call') {
    if (!hasId) return
    const name = params && typeof params.name === 'string' ? params.name : ''
    const tool = TOOL_MAP.get(name)
    if (!tool) {
      sendError(id, -32602, `Unknown tool: ${name}`)
      return
    }
    try {
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      const output = await tool.handler(toolArgs)
      sendMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
          structuredContent: output,
          isError: false,
        },
      })
    } catch (err) {
      sendMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
          isError: true,
        },
      })
    }
    return
  }

  if (hasId) sendError(id, -32601, `Method not found: ${method}`)
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
})

rl.on('line', (line) => {
  if (!line || !line.trim()) return
  if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
    sendError(null, -32600, 'Request line too large')
    return
  }
  let parsed
  try {
    parsed = JSON.parse(line)
  } catch {
    sendError(null, -32600, 'Parse error')
    return
  }
  Promise.resolve(handleRequest(parsed)).catch((err) => {
    sendError(parsed?.id ?? null, -32603, err instanceof Error ? err.message : String(err))
  })
})

rl.on('close', () => {
  process.exit(0)
})

process.on('SIGTERM', () => process.exit(0))
process.on('SIGINT', () => process.exit(0))
