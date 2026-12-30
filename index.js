/**
 * Host half of the quota widget bundle.
 *
 * Authenticated, read-only quota routes for the browser half:
 *   GET  /plugins/minimax-quota/usage          -> MiniMax M Plan 5h/weekly windows
 *   GET  /plugins/minimax-quota/qianfan-usage  -> Baidu Qianfan Token Plan (personal) quota
 *   POST /plugins/minimax-quota/qianfan-cookie -> manual console Cookie import (fallback)
 *   POST /plugins/minimax-quota/qianfan-login/start  -> open a dedicated browser login window
 *   GET  /plugins/minimax-quota/qianfan-login/status -> poll the login attempt
 *   POST /plugins/minimax-quota/qianfan-login/cancel -> close the login window
 *
 * Credentials stay on the Host; only normalized, credential-free numbers or login
 * state reach the browser.
 */
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'

const DEFAULT_ENDPOINT = 'https://api.minimax.cn/backend/account/token_plan/remains_percent'
const DEFAULT_CREDENTIAL_REF = 'MINIMAX_CN_API_KEY'
const DEFAULT_QIANFAN_ENDPOINT = 'https://console.bce.baidu.com/api/qianfan/charge/tokenPlanPersonal/resource'
const DEFAULT_QIANFAN_CREDENTIAL_REF = 'QIANFAN_CONSOLE_COOKIE'
const DEFAULT_QIANFAN_API_KEY_REF = 'QIANFAN_TOKEN_PLAN_API_KEY'
const DEFAULT_QIANFAN_MODELS_ENDPOINT = 'https://qianfan.baidubce.com/v2/tokenplan/personal/models'
const DEFAULT_COPILOT_USAGE_ENDPOINT = 'https://api.github.com/copilot_internal/user'
const DEFAULT_GEMINI_CREDENTIAL_REF = 'GOOGLE_API_KEY'
const DEFAULT_GEMINI_MODELS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models'
const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest'
const DEFAULT_GEMINI_QUOTA_CREDENTIAL_REF = 'GOOGLE_CLOUD_QUOTA_KEY'
const GEMINI_PROVIDER_ENTRY_ID = 'llm-pi-ai'
const GEMINI_PROVIDER_ID = 'google'
const GOOGLE_OAUTH_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const GOOGLE_CLOUD_QUOTA_API = 'https://cloudquotas.googleapis.com/v1'
// Cloud Quotas rejected the narrower cloud-platform.read-only / cloudquotas.readonly
// scopes with ACCESS_TOKEN_SCOPE_INSUFFICIENT in live testing; the service account's
// IAM roles (cloudquotas.viewer, monitoring.viewer) bound what this token can do.
const GOOGLE_CLOUD_PLATFORM_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
const GEMINI_QUOTA_SERVICE = 'generativelanguage.googleapis.com'
const GEMINI_QUOTA_CACHE_MS = 15 * 60 * 1000
// Gemini's catalog also lists image, speech, embedding, live and robotics models;
// the status page only offers plain text-generation models for selection.
const GEMINI_NON_CHAT_ID = /(?:^|[-_])(?:tts|image|images|embedding|embeddings|transcribe|audio|native-audio|live|robotics|computer-use|nano-banana)(?=$|[-_])/i
const COPILOT_USAGE_HEADERS = {
  accept: 'application/json',
  'user-agent': 'GitHubCopilotChat/0.35.0',
  'editor-version': 'vscode/1.107.0',
  'editor-plugin-version': 'copilot-chat/0.35.0',
  'copilot-integration-id': 'vscode-chat',
  'x-github-api-version': '2026-06-01',
}
const DEFAULT_OAUTH_PROVIDERS = [
  { id: 'github-copilot', displayName: 'GitHub Copilot' },
  { id: 'openai-codex', displayName: 'OpenAI Codex (ChatGPT Plus/Pro)' },
  { id: 'anthropic', displayName: 'Claude (Anthropic)' },
  { id: 'google-ai-ultra', displayName: 'Google AI Ultra' },
]
const QIANFAN_ORIGIN = 'https://console.bce.baidu.com'
const QIANFAN_PAGE = 'https://console.bce.baidu.com/qianfan/resource/token-plan'
const QIANFAN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const REQUEST_TIMEOUT_MS = 15000
const LOGIN_TIMEOUT_MS = 180000
const LOGIN_POLL_MS = 1200
const BROWSER_CANDIDATES = [
  process.env.QIANFAN_BROWSER_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter((value) => typeof value === 'string' && value.length > 0)

export const inject = ['credentials']

function clampPercent(value) {
  const n = Number.parseFloat(String(value ?? '').replace('%', ''))
  if (!Number.isFinite(n)) return 0
  return Math.min(100, Math.max(0, n))
}

function positiveNumberOrNull(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function toWindow(entry, usedKey, totalKey, statusKey, endKey, remainsKey) {
  const usedPercent = clampPercent(entry[usedKey])
  const totalPercent = clampPercent(entry[totalKey]) || 100
  const status = Number(entry[statusKey]) || 0
  return {
    usedPercent,
    remainingPercent: status === 3 ? 100 : Math.max(0, totalPercent - usedPercent),
    totalPercent,
    status,
    endTime: positiveNumberOrNull(entry[endKey]),
    remainsMs: positiveNumberOrNull(entry[remainsKey]),
  }
}

export function normalizeQuota(payload) {
  const list = payload && Array.isArray(payload.model_remains) ? payload.model_remains : []
  const entry = list.find((item) => item && item.model_name === 'general') || list[0]
  if (!entry) return null
  return {
    pool: typeof entry.model_name === 'string' ? entry.model_name : 'general',
    fiveHour: toWindow(
      entry,
      'current_interval_used_percent',
      'current_interval_total_percent',
      'current_interval_status',
      'end_time',
      'remains_time',
    ),
    weekly: toWindow(
      entry,
      'current_weekly_used_percent',
      'current_weekly_total_percent',
      'current_weekly_status',
      'weekly_end_time',
      'weekly_remains_time',
    ),
  }
}

function qianfanResourceItem(payload) {
  const result = payload && payload.result !== undefined ? payload.result : payload
  if (!result) return null
  if (Array.isArray(result.items)) {
    return result.items.find((item) => item && typeof item === 'object') || null
  }
  if (Array.isArray(result)) return result.find((item) => item && typeof item === 'object') || null
  if (typeof result === 'object') return result
  return null
}

/**
 * Normalize the console `result` envelope returned by tokenPlanPersonal/resource.
 * Supports the credit and token billing modes; never copies the plan apiKey.
 */
export function normalizeQianfanResource(payload) {
  const item = qianfanResourceItem(payload)
  if (!item) return null
  const mode = String(item.billingMode || '').toLowerCase()
  const isToken = mode === 'token' || (mode !== 'credit' && (item.totalTokens !== undefined || item.usedTokens !== undefined))
  const totalRaw = Number(isToken ? item.totalTokens : item.totalCredits)
  const usedRaw = Number(isToken ? item.usedTokens : item.usedCredits)
  const total = Number.isFinite(totalRaw) && totalRaw > 0 ? totalRaw : 0
  const used = Number.isFinite(usedRaw) && usedRaw > 0 ? usedRaw : 0
  const usedPercent = total > 0 ? Math.min(100, Math.max(0, (used / total) * 100)) : null
  const textOrNull = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
  return {
    billingMode: isToken ? 'token' : 'credit',
    unit: isToken ? 'tokens' : 'credits',
    planType: textOrNull(item.planType),
    resourceStatus: textOrNull(item.resourceStatus),
    total,
    used,
    remaining: Math.max(0, total - used),
    usedPercent,
    expiresAt: item.expiresAt !== undefined && item.expiresAt !== null ? String(item.expiresAt) : null,
    nextResetTime: item.nextResetTime !== undefined && item.nextResetTime !== null ? String(item.nextResetTime) : null,
    autoRenew: Boolean(item.autoRenew),
  }
}

/* ------------------------------------------------------------------ GitHub Copilot usage */

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Restate one quota snapshot from /copilot_internal/user without its raw envelope. */
export function normalizeCopilotSnapshot(raw, id) {
  if (!raw || typeof raw !== 'object') return null
  const entitlement = finiteNumberOrNull(raw.entitlement)
  const remaining = finiteNumberOrNull(raw.remaining) ?? finiteNumberOrNull(raw.quota_remaining)
  const creditsUsed = finiteNumberOrNull(raw.credits_used)
  const percentRemaining = finiteNumberOrNull(raw.percent_remaining)
  const unlimited = raw.unlimited === true
  const hasQuota = raw.has_quota === true
  const hasNumericQuota = (entitlement !== null && entitlement > 0) || (creditsUsed !== null && creditsUsed > 0)
  let usedPercent = null
  if (!unlimited && (hasQuota || hasNumericQuota)) {
    if (percentRemaining !== null) usedPercent = clampPercent(100 - percentRemaining)
    else if (entitlement !== null && entitlement > 0 && remaining !== null) {
      usedPercent = clampPercent(((entitlement - Math.max(0, remaining)) / entitlement) * 100)
    } else if (entitlement !== null && entitlement > 0 && creditsUsed !== null) {
      usedPercent = clampPercent((creditsUsed / entitlement) * 100)
    }
  }
  return {
    id,
    entitlement,
    remaining,
    creditsUsed,
    usedPercent,
    unlimited,
    hasQuota,
    tokenBasedBilling: raw.token_based_billing === true,
    overageCount: finiteNumberOrNull(raw.overage_count),
    overagePermitted: raw.overage_permitted === true,
  }
}

function copilotResetAt(payload) {
  const raw = typeof payload.quota_reset_date_utc === 'string' && payload.quota_reset_date_utc
    ? payload.quota_reset_date_utc
    : typeof payload.quota_reset_date === 'string'
      ? payload.quota_reset_date
      : null
  if (!raw) return null
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : null
}

/** Normalize the personal Copilot plan response for the browser half. */
export function normalizeCopilotUsage(payload) {
  const raw = payload && typeof payload === 'object' ? payload : {}
  const snapshots = raw.quota_snapshots && typeof raw.quota_snapshots === 'object' ? raw.quota_snapshots : {}
  return {
    plan: typeof raw.copilot_plan === 'string' ? raw.copilot_plan : null,
    accessTypeSku: typeof raw.access_type_sku === 'string' ? raw.access_type_sku : null,
    resetAt: copilotResetAt(raw),
    canUpgrade: raw.can_upgrade_plan === true,
    tokenBasedBilling: raw.token_based_billing === true,
    quotas: {
      chat: normalizeCopilotSnapshot(snapshots.chat, 'chat'),
      completions: normalizeCopilotSnapshot(snapshots.completions, 'completions'),
      premium: normalizeCopilotSnapshot(snapshots.premium_interactions, 'premium_interactions'),
    },
  }
}

function copilotOAuthToken(record) {
  if (!record || record.kind !== 'grant' || !record.payload || typeof record.payload !== 'object') return null
  if (record.payload.type !== 'oauth') return null
  const token = record.payload.refresh
  return typeof token === 'string' && token.length > 0 ? token : null
}

function copilotUsageUrl(record, configuredEndpoint) {
  if (typeof configuredEndpoint === 'string' && configuredEndpoint.length > 0) return configuredEndpoint
  const payload = record && record.payload && typeof record.payload === 'object' ? record.payload : {}
  const enterprise = typeof payload.enterpriseUrl === 'string' ? payload.enterpriseUrl.trim() : ''
  if (enterprise && enterprise !== 'github.com') {
    try {
      const parser = new URL(/^https?:\/\//iu.test(enterprise) ? enterprise : `https://${enterprise}`)
      if (parser.hostname) return `https://api.${parser.hostname}/copilot_internal/user`
    } catch {}
  }
  return DEFAULT_COPILOT_USAGE_ENDPOINT
}

function sendJson(res, status, body) {
  if (res.writableEnded) return
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

export function normalizeCookieInput(raw) {
  let value = String(raw ?? '').trim()
  value = value.replace(/^cookie\s*:\s*/i, '').replace(/^['"]|['"]$/g, '').trim()
  return value
}

async function readJsonBody(req, limit = 65536) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > limit) throw Object.assign(new Error('request body too large'), { code: 'BODY_TOO_LARGE' })
    chunks.push(buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function methodNotAllowed(res, allow = 'GET') {
  res.writeHead(405, { allow, 'cache-control': 'no-store' })
  res.end()
}

async function handleMinimax(ctx, credentialRef, endpoint, req, res) {
  if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res)
  try {
    const resolved = await ctx.credentials.resolve(credentialRef)
    if (!resolved || typeof resolved.value !== 'string' || resolved.value.length === 0) {
      sendJson(res, 503, { ok: false, code: 'MISSING_CREDENTIAL' })
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    let upstream
    let text
    try {
      upstream = await fetch(endpoint, {
        headers: { accept: 'application/json', authorization: `Bearer ${resolved.value}` },
        signal: controller.signal,
      })
      text = await upstream.text()
    } catch (error) {
      const aborted = error && (error.name === 'AbortError' || error.name === 'TimeoutError')
      sendJson(res, aborted ? 504 : 502, {
        ok: false,
        code: aborted ? 'TIMEOUT' : 'UPSTREAM_UNREACHABLE',
        message: error && error.message ? error.message : 'MiniMax quota request failed',
      })
      return
    } finally {
      clearTimeout(timer)
    }
    let payload = null
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
    if (!upstream.ok) {
      sendJson(res, 502, {
        ok: false,
        code: upstream.status === 401 || upstream.status === 403 ? 'INVALID_CREDENTIAL' : `UPSTREAM_HTTP_${upstream.status}`,
        status: upstream.status,
        message: `MiniMax quota endpoint returned HTTP ${upstream.status}`,
      })
      return
    }
    const statusCode = payload && payload.base_resp ? payload.base_resp.status_code : undefined
    if (Number(statusCode) !== 0) {
      sendJson(res, 502, {
        ok: false,
        code: 'UPSTREAM_STATUS',
        status: statusCode,
        message: payload && payload.base_resp && payload.base_resp.status_msg
          ? payload.base_resp.status_msg
          : 'MiniMax quota query was not accepted',
      })
      return
    }
    const normalized = normalizeQuota(payload)
    if (!normalized) {
      sendJson(res, 502, { ok: false, code: 'EMPTY_RESPONSE' })
      return
    }
    sendJson(res, 200, { ok: true, fetchedAt: Date.now(), ...normalized })
  } catch (error) {
    sendJson(res, 500, { ok: false, code: 'INTERNAL', message: error && error.message ? error.message : String(error) })
  }
}

async function handleCopilotUsage(ctx, configuredEndpoint, req, res) {
  if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res)
  try {
    let record = null
    try {
      record = await ctx.credentials.readRecord('llm-pi-ai/github-copilot')
    } catch {
      record = null
    }
    const token = copilotOAuthToken(record)
    if (!token) {
      sendJson(res, 503, { ok: false, code: 'COPILOT_NOT_LOGGED_IN' })
      return
    }
    const endpoint = copilotUsageUrl(record, configuredEndpoint)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    let upstream
    let text
    try {
      upstream = await fetch(endpoint, {
        headers: { ...COPILOT_USAGE_HEADERS, authorization: `Bearer ${token}` },
        signal: controller.signal,
      })
      text = await upstream.text()
    } catch (error) {
      const aborted = error && (error.name === 'AbortError' || error.name === 'TimeoutError')
      sendJson(res, aborted ? 504 : 502, {
        ok: false,
        code: aborted ? 'TIMEOUT' : 'UPSTREAM_UNREACHABLE',
        message: error && error.message ? error.message : 'GitHub Copilot quota request failed',
      })
      return
    } finally {
      clearTimeout(timer)
    }
    let payload = null
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
    if (!upstream.ok) {
      if (upstream.status === 401 || upstream.status === 403) {
        sendJson(res, 401, { ok: false, code: 'COPILOT_AUTH_EXPIRED', status: upstream.status })
        return
      }
      sendJson(res, 502, {
        ok: false,
        code: `UPSTREAM_HTTP_${upstream.status}`,
        status: upstream.status,
        message: payload && typeof payload.message === 'string' ? payload.message.slice(0, 200) : '',
      })
      return
    }
    if (!payload || typeof payload !== 'object') {
      sendJson(res, 502, { ok: false, code: 'EMPTY_RESPONSE' })
      return
    }
    const usage = normalizeCopilotUsage(payload)
    if (!usage.quotas.chat && !usage.quotas.completions && !usage.quotas.premium) {
      sendJson(res, 502, { ok: false, code: 'EMPTY_RESPONSE' })
      return
    }
    sendJson(res, 200, { ok: true, fetchedAt: Date.now(), ...usage })
  } catch (error) {
    sendJson(res, 500, { ok: false, code: 'INTERNAL', message: error && error.message ? error.message : String(error) })
  }
}

/* ------------------------------------------------------------------ Gemini status + model selection */

export function normalizeGeminiModels(payload) {
  const list = payload && Array.isArray(payload.models) ? payload.models : []
  const models = []
  let total = 0
  for (const item of list) {
    if (!item || typeof item.name !== 'string') continue
    total += 1
    const id = item.name.replace(/^models\//, '')
    const methods = Array.isArray(item.supportedGenerationMethods) ? item.supportedGenerationMethods : []
    if (!/^(?:gemini|gemma)/i.test(id) || !methods.includes('generateContent')) continue
    if (GEMINI_NON_CHAT_ID.test(id)) continue
    models.push({
      id,
      displayName: typeof item.displayName === 'string' && item.displayName ? item.displayName : id,
      inputTokenLimit: positiveNumberOrNull(item.inputTokenLimit),
      outputTokenLimit: positiveNumberOrNull(item.outputTokenLimit),
    })
  }
  return { total, models }
}

function geminiSelectionFile() {
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'plugins', 'minimax-quota', 'gemini-selection.json')
}

function readGeminiSelection(fallback) {
  try {
    const doc = JSON.parse(fs.readFileSync(geminiSelectionFile(), 'utf8'))
    if (doc && typeof doc.model === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(doc.model)) return doc.model
  } catch {}
  return typeof fallback === 'string' && fallback ? fallback : DEFAULT_GEMINI_MODEL
}

function writeGeminiSelection(model) {
  const file = geminiSelectionFile()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `${JSON.stringify({ model, updatedAt: Date.now() }, null, 2)}\n`, 'utf8')
}

// Each subscription tab controls the live DSH catalog used by the composer.
// Gemini and Qianfan are pi-ai providers with an explicit `models` list. The
// MiniMax plugin treats its non-empty `modelOverrides` array as the chat-model
// whitelist while keeping the full discovered catalog in models.json.
const MODEL_VISIBILITY_PROVIDERS = Object.freeze({
  google: { key: 'google', providerId: 'google', entryId: 'llm-pi-ai', stateFile: 'gemini-model-visibility.json', kind: 'pi-provider' },
  qianfan: { key: 'qianfan', providerId: 'qianfan', entryId: 'llm-pi-ai', stateFile: 'qianfan-model-visibility.json', kind: 'pi-provider' },
  minimax: { key: 'minimax', providerId: 'minimax-api', entryId: 'minimax-api', stateFile: 'minimax-model-visibility.json', kind: 'minimax-overrides' },
})

function visibilityProvider(name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(MODEL_VISIBILITY_PROVIDERS, name)
    ? MODEL_VISIBILITY_PROVIDERS[name]
    : null
}

function modelVisibilityFile(provider) {
  const cfg = visibilityProvider(provider)
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'plugins', 'minimax-quota', cfg ? cfg.stateFile : 'model-visibility.json')
}

function minimaxCatalogFile() {
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'plugins', 'dsh-minimax-api', 'models.json')
}

function normalizeGeminiModelId(value) {
  if (typeof value !== 'string') return null
  const id = value.trim()
  return /^[A-Za-z0-9._-]{1,200}$/.test(id) ? id : null
}

export function normalizeGeminiModelChoices(values) {
  const choices = []
  const seen = new Set()
  for (const value of Array.isArray(values) ? values : []) {
    const id = normalizeGeminiModelId(typeof value === 'string' ? value : value && value.id)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const rawName = value && typeof value === 'object' && typeof value.name === 'string' ? value.name.trim() : ''
    choices.push({ id, name: rawName ? rawName.slice(0, 200) : id })
  }
  return choices
}

function mergeGeminiModelChoices(...groups) {
  const merged = new Map()
  for (const group of groups) {
    for (const choice of normalizeGeminiModelChoices(group)) {
      const existing = merged.get(choice.id)
      if (!existing) merged.set(choice.id, { ...choice })
      else if (choice.name !== choice.id) existing.name = choice.name
    }
  }
  return [...merged.values()]
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function mergeOverrideMaps(...maps) {
  const merged = {}
  for (const map of maps) {
    if (!isPlainRecord(map)) continue
    for (const id of Object.keys(map)) {
      if (!normalizeGeminiModelId(id) || id === '__proto__' || id === 'prototype' || id === 'constructor') continue
      if (isPlainRecord(map[id])) merged[id] = structuredClone(map[id])
    }
  }
  return merged
}

function readModelVisibilityState(provider) {
  try {
    const doc = JSON.parse(fs.readFileSync(modelVisibilityFile(provider), 'utf8'))
    const all = normalizeGeminiModelChoices(doc && (doc.all || doc.allModels))
    const allowed = new Set(all.map((item) => item.id))
    const selected = []
    for (const value of Array.isArray(doc && doc.selected) ? doc.selected : []) {
      const id = normalizeGeminiModelId(value)
      if (id && allowed.has(id) && !selected.includes(id)) selected.push(id)
    }
    const overrides = {}
    if (isPlainRecord(doc && doc.overrides)) {
      for (const id of allowed) {
        if (id === '__proto__' || id === 'prototype' || id === 'constructor') continue
        if (Object.prototype.hasOwnProperty.call(doc.overrides, id) && isPlainRecord(doc.overrides[id])) {
          overrides[id] = structuredClone(doc.overrides[id])
        }
      }
    }
    const refreshError = doc && doc.refreshError === true
    const lastError = typeof (doc && doc.lastRefreshError) === 'string' ? doc.lastRefreshError.slice(0, 300) : ''
    const lastVerifiedAt = Number.isFinite(doc && doc.lastVerifiedAt) && doc.lastVerifiedAt > 0 ? doc.lastVerifiedAt : 0
    return { all, selected, overrides, refreshError, lastError, lastVerifiedAt }
  } catch {
    return { all: [], selected: [], overrides: {}, refreshError: false, lastError: '', lastVerifiedAt: 0 }
  }
}

function writeModelVisibilityState(provider, all, selected, overrides = {}, meta = {}) {
  const file = modelVisibilityFile(provider)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const payload = { version: 1, all, selected, updatedAt: Date.now() }
  if (Object.keys(overrides).length > 0) payload.overrides = overrides
  if (meta.refreshError === true) {
    payload.refreshError = true
    payload.lastRefreshError = typeof meta.lastError === 'string' ? meta.lastError.slice(0, 300) : ''
  }
  if (Number.isFinite(meta.lastVerifiedAt) && meta.lastVerifiedAt > 0) payload.lastVerifiedAt = meta.lastVerifiedAt
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
}

function readMinimaxCatalogChoices() {
  try {
    const doc = JSON.parse(fs.readFileSync(minimaxCatalogFile(), 'utf8'))
    const rows = Array.isArray(doc && doc.models) ? doc.models : []
    return normalizeGeminiModelChoices(rows
      .filter((row) => isPlainRecord(row) && row.category === 'chat')
      .map((row) => ({ id: row.id, name: typeof row.name === 'string' ? row.name : row.displayName })))
  } catch {
    return []
  }
}

function optionalService(ctx, name) {
  try {
    return ctx && typeof ctx.get === 'function' ? ctx.get(name) : null
  } catch {
    return null
  }
}

async function readInstalledModelChoices(ctx, cfg) {
  const llm = optionalService(ctx, 'llm')
  if (!llm || typeof llm.listModels !== 'function') {
    return { ok: false, models: [], message: 'The DSH model catalog service is unavailable' }
  }
  try {
    const models = normalizeGeminiModelChoices(await llm.listModels(cfg.providerId))
    if (models.length === 0) return { ok: false, models: [], message: `The ${cfg.providerId} provider has no installed models` }
    return { ok: true, models }
  } catch (error) {
    return { ok: false, models: [], message: error && error.message ? String(error.message).slice(0, 300) : 'Could not read the DSH model catalog' }
  }
}

function findModelProviderEntry(editor, cfg) {
  try {
    for (const entry of editor.entries()) {
      if (!entry) continue
      const id = entry.options && entry.options.id
      if (id === cfg.entryId || entry.patchId === cfg.entryId || entry.id === cfg.entryId) return entry
    }
  } catch {}
  return null
}

function readRawConfiguredModels(entry, cfg) {
  try {
    const config = entry && entry.options && entry.options.config
    if (cfg.kind === 'minimax-overrides') return Array.isArray(config && config.modelOverrides) ? config.modelOverrides : []
    return config && config.providers && config.providers[cfg.providerId]
      ? config.providers[cfg.providerId].models
      : null
  } catch {
    return null
  }
}

function readConfiguredModelState(entry, cfg) {
  const raw = readRawConfiguredModels(entry, cfg)
  if (!Array.isArray(raw) || raw.length === 0) return { ids: null, raw: null, overrides: {} }
  const ids = normalizeGeminiModelChoices(raw).map((item) => item.id)
  const overrides = {}
  for (const row of raw) {
    const id = normalizeGeminiModelId(row && row.id)
    if (id && isPlainRecord(row) && id !== '__proto__' && id !== 'prototype' && id !== 'constructor') overrides[id] = structuredClone(row)
  }
  return { ids: ids.length > 0 ? ids : null, raw: structuredClone(raw), overrides }
}

function collectAvailableModelChoices(cfg, live, stored, explicit) {
  const liveChoices = live.ok ? live.models : []
  const explicitChoices = (explicit.ids || []).map((id) => ({ id }))
  if (cfg.kind === 'minimax-overrides') {
    return mergeGeminiModelChoices(stored.all, readMinimaxCatalogChoices(), explicitChoices, liveChoices)
  }
  if (live.ok && explicit.ids === null) return liveChoices
  return mergeGeminiModelChoices(stored.all, explicitChoices, liveChoices)
}

function filterOverrideCache(overrides, allowedIds) {
  const kept = {}
  for (const id of allowedIds) {
    if (Object.prototype.hasOwnProperty.call(overrides, id)) kept[id] = structuredClone(overrides[id])
  }
  return kept
}

async function readModelVisibility(ctx, providerName, options = {}) {
  const cfg = visibilityProvider(providerName)
  try {
    if (!cfg) throw new Error('Unknown model visibility provider')
    const llm = optionalService(ctx, 'llm')
    const editor = optionalService(ctx, 'configEditor')
    const canEdit = Boolean(editor && typeof editor.edit === 'function' && typeof editor.entries === 'function')
    const entry = canEdit ? findModelProviderEntry(editor, cfg) : null
    const stored = readModelVisibilityState(providerName)
    const explicit = entry ? readConfiguredModelState(entry, cfg) : { ids: null, raw: null, overrides: {} }
    const force = options && options.force === true
    // Opening the page is a cache read. Contact the model catalog service only
    // for a cold start, an explicit refresh, or recovery after a failed refresh.
    const shouldRefresh = force || stored.all.length === 0 || stored.refreshError
    let live = { ok: false, models: [], message: '' }
    let refreshFailure = ''
    if (shouldRefresh) {
      live = await readInstalledModelChoices(ctx, cfg)
      if (!live.ok) refreshFailure = live.message || `Could not read the ${cfg.providerId} model catalog`
    }
    const problems = []
    if (!llm) problems.push('llm service unavailable')
    else if (typeof llm.listModels !== 'function') problems.push('llm.listModels unavailable')
    if (!canEdit) problems.push('configEditor service unavailable')
    else if (!entry) problems.push(`provider entry ${cfg.entryId} unavailable`)
    if (refreshFailure) problems.push(refreshFailure)
    const availableModels = collectAvailableModelChoices(cfg, live, stored, explicit)
    const allowed = new Set(availableModels.map((item) => item.id))
    const visibleModels = (explicit.ids || (shouldRefresh && live.ok ? live.models.map((item) => item.id) : stored.selected))
      .filter((id, index, list) => allowed.has(id) && list.indexOf(id) === index)
    // Keep the original rich model definitions for every provider. Narrowing a
    // provider removes hidden models from the live catalog, so this cache is
    // what lets a later save restore them without losing names or capabilities.
    const rawOverrides = filterOverrideCache(
      mergeOverrideMaps(stored.overrides, explicit.overrides),
      availableModels.map((item) => item.id),
    )
    const now = Date.now()
    const nextMeta = {
      refreshError: Boolean(refreshFailure),
      lastError: refreshFailure,
      lastVerifiedAt: shouldRefresh && live.ok ? now : stored.lastVerifiedAt,
    }
    const stateChanged = availableModels.length > 0 && (JSON.stringify(stored.all) !== JSON.stringify(availableModels)
      || JSON.stringify(stored.selected) !== JSON.stringify(visibleModels)
      || JSON.stringify(stored.overrides) !== JSON.stringify(rawOverrides))
    const metaChanged = stored.refreshError !== nextMeta.refreshError || stored.lastError !== nextMeta.lastError
      || stored.lastVerifiedAt !== nextMeta.lastVerifiedAt
    if (stateChanged || metaChanged || (shouldRefresh && availableModels.length > 0)) {
      try {
        writeModelVisibilityState(providerName, availableModels, visibleModels, rawOverrides, nextMeta)
      } catch {}
    }
    const hasCatalog = availableModels.length > 0
    return {
      provider: providerName,
      visibilitySupported: Boolean(canEdit && entry && hasCatalog),
      visibilityExplicit: Boolean(explicit.ids && explicit.ids.length > 0),
      availableModels,
      visibleModels,
      visibilityCached: !(shouldRefresh && live.ok),
      visibilityRefreshed: Boolean(shouldRefresh && live.ok),
      visibilityCheckedAt: nextMeta.lastVerifiedAt || null,
      visibilityRefreshError: refreshFailure && hasCatalog ? refreshFailure : null,
      visibilityError: hasCatalog ? null : (problems.join('; ') || 'No installed model catalog is available'),
    }
  } catch (error) {
    return {
      provider: providerName,
      visibilitySupported: false,
      visibilityExplicit: false,
      visibilityCached: false,
      visibilityRefreshed: false,
      availableModels: [],
      visibleModels: [],
      visibilityError: error && error.message ? String(error.message).slice(0, 300) : 'Could not inspect model visibility',
    }
  }
}

async function readGeminiVisibility(ctx, options = {}) {
  return readModelVisibility(ctx, 'google', options)
}

function normalizeProxyUrl(raw) {
  let value = String(raw || '').trim()
  if (!value) return null
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed
  } catch {
    return null
  }
}

// Node's fetch ignores the Windows system proxy. Google is reachable here through
// that proxy, so resolve the system setting and tunnel HTTPS with CONNECT when set.
function systemProxyFor(targetUrl) {
  const isHttps = targetUrl.startsWith('https:')
  const env = process.env
  const fromEnv = (isHttps ? env.HTTPS_PROXY || env.https_proxy : env.HTTP_PROXY || env.http_proxy) || env.ALL_PROXY || env.all_proxy
  if (fromEnv) {
    const parsed = normalizeProxyUrl(fromEnv)
    if (parsed) return parsed
  }
  if (process.platform !== 'win32') return null
  try {
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
    const enable = spawnSync('reg.exe', ['query', key, '/v', 'ProxyEnable'], { encoding: 'utf8', windowsHide: true })
    const enableText = `${enable.stdout || ''}`
    if (!/ProxyEnable\s+REG_DWORD\s+(?:0x)?1\b/i.test(enableText)) return null
    const server = spawnSync('reg.exe', ['query', key, '/v', 'ProxyServer'], { encoding: 'utf8', windowsHide: true })
    const match = `${server.stdout || ''}`.match(/ProxyServer\s+REG_(?:SZ|EXPAND_SZ)\s+([^\r\n]+)/i)
    if (!match) return null
    let value = match[1].trim()
    if (value.includes('=')) {
      const map = new Map()
      for (const part of value.split(';')) {
        const index = part.indexOf('=')
        if (index > 0) map.set(part.slice(0, index).trim().toLowerCase(), part.slice(index + 1).trim())
      }
      value = (isHttps ? map.get('https') : map.get('http')) || map.get('http') || map.get('https') || ''
    }
    return normalizeProxyUrl(value)
  } catch {
    return null
  }
}

function fetchTextThroughProxy(targetUrl, headers, proxy, timeoutMs, options) {
  return new Promise((resolve, reject) => {
    const target = new URL(targetUrl)
    const isHttps = target.protocol === 'https:'
    const targetPort = Number(target.port) || (isHttps ? 443 : 80)
    const method = options && typeof options.method === 'string' && options.method ? options.method.toUpperCase() : 'GET'
    const requestBody = options && options.body !== undefined && options.body !== null ? Buffer.from(String(options.body), 'utf8') : null
    let settled = false
    let timer = null
    let tunnelReq = null
    let tunneled = null
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try { tunnelReq?.destroy() } catch {}
      try { tunneled?.destroy() } catch {}
      fn(value)
    }
    timer = setTimeout(() => finish(reject, Object.assign(new Error('Gemini request timed out'), { name: 'AbortError' })), timeoutMs)
    const proxyHeaders = { Host: `${target.hostname}:${targetPort}` }
    if (proxy.username) {
      const user = decodeURIComponent(proxy.username)
      const pass = decodeURIComponent(proxy.password)
      proxyHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`
    }
    const connectTransport = proxy.protocol === 'https:' ? https : http
    tunnelReq = connectTransport.request({
      host: proxy.hostname,
      port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: `${target.hostname}:${targetPort}`,
      headers: proxyHeaders,
    })
    tunnelReq.once('connect', (tunnelResponse, socket, head) => {
      if (tunnelResponse.statusCode !== 200) {
        socket.destroy()
        finish(reject, new Error(`Proxy CONNECT returned HTTP ${tunnelResponse.statusCode}`))
        return
      }
      tunneled = isHttps ? tls.connect({ socket, servername: target.hostname }) : socket
      let responseBuffer = Buffer.alloc(0)
      const parseResponse = () => {
        const separator = responseBuffer.indexOf('\r\n\r\n')
        if (separator < 0) {
          finish(reject, new Error('Malformed Gemini HTTP response'))
          return
        }
        const lines = responseBuffer.subarray(0, separator).toString('latin1').split('\r\n')
        const statusMatch = lines[0].match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/)
        if (!statusMatch) {
          finish(reject, new Error('Malformed Gemini HTTP status line'))
          return
        }
        const status = Number(statusMatch[1])
        const responseHeaders = {}
        for (let i = 1; i < lines.length; i++) {
          const colon = lines[i].indexOf(':')
          if (colon > 0) responseHeaders[lines[i].slice(0, colon).trim().toLowerCase()] = lines[i].slice(colon + 1).trim()
        }
        let body = responseBuffer.subarray(separator + 4)
        if (/chunked/i.test(responseHeaders['transfer-encoding'] || '')) {
          const chunks = []
          let pos = 0
          while (pos < body.length) {
            const lineEnd = body.indexOf('\r\n', pos)
            if (lineEnd < 0) {
              finish(reject, new Error('Incomplete chunked Gemini response'))
              return
            }
            const size = Number.parseInt(body.subarray(pos, lineEnd).toString('ascii').split(';')[0].trim(), 16)
            if (!Number.isFinite(size)) {
              finish(reject, new Error('Malformed chunked Gemini response'))
              return
            }
            pos = lineEnd + 2
            if (size === 0) break
            if (pos + size > body.length) {
              finish(reject, new Error('Incomplete chunked Gemini response'))
              return
            }
            chunks.push(body.subarray(pos, pos + size))
            pos += size + 2
          }
          body = Buffer.concat(chunks)
        } else if (responseHeaders['content-length'] !== undefined) {
          const length = Number(responseHeaders['content-length'])
          if (Number.isFinite(length) && body.length >= length) body = body.subarray(0, length)
        }
        finish(resolve, { ok: status >= 200 && status < 300, status, text: body.toString('utf8') })
      }
      const send = () => {
        const lines = [`${method} ${target.pathname}${target.search} HTTP/1.1`, `Host: ${target.host}`, 'Connection: close']
        let hasContentLength = false
        for (const [name, value] of Object.entries({ ...headers })) {
          const lower = name.toLowerCase()
          if (lower === 'host' || lower === 'connection') continue
          if (lower === 'content-length') hasContentLength = true
          lines.push(`${name}: ${value}`)
        }
        if (requestBody && !hasContentLength) lines.push(`Content-Length: ${requestBody.length}`)
        tunneled.write(`${lines.join('\r\n')}\r\n\r\n`)
        if (requestBody) tunneled.write(requestBody)
      }
      if (isHttps) {
        tunneled.once('secureConnect', () => {
          if (head && head.length > 0) tunneled.write(head)
          send()
        })
      } else {
        if (head && head.length > 0) tunneled.write(head)
        send()
      }
      tunneled.on('data', (chunk) => { responseBuffer = Buffer.concat([responseBuffer, chunk]) })
      tunneled.on('end', () => { if (!settled) parseResponse() })
      tunneled.on('close', () => { if (!settled) finish(reject, new Error('Gemini connection closed before the response completed')) })
      tunneled.on('error', (error) => finish(reject, error))
    })
    tunnelReq.once('error', (error) => finish(reject, error))
    tunnelReq.end()
  })
}

async function fetchTextForGemini(url, headers, timeoutMs, options) {
  const requestOptions = options && typeof options === 'object' ? options : {}
  const proxy = systemProxyFor(url)
  if (proxy) return fetchTextThroughProxy(url, headers, proxy, timeoutMs, requestOptions)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const init = { headers, signal: controller.signal }
    if (typeof requestOptions.method === 'string' && requestOptions.method) init.method = requestOptions.method
    if (requestOptions.body !== undefined && requestOptions.body !== null) init.body = requestOptions.body
    const upstream = await fetch(url, init)
    const text = await upstream.text()
    return { ok: upstream.ok, status: upstream.status, text }
  } finally {
    clearTimeout(timer)
  }
}

async function readGeminiModels(apiKey, endpoint) {
  const url = `${endpoint}${endpoint.includes('?') ? '&' : '?'}pageSize=1000`
  let upstream
  let text
  try {
    const response = await fetchTextForGemini(url, { accept: 'application/json', 'x-goog-api-key': apiKey }, REQUEST_TIMEOUT_MS)
    upstream = response
    text = response.text
  } catch (error) {
    const aborted = error && (error.name === 'AbortError' || error.name === 'TimeoutError')
    return {
      ok: false,
      code: aborted ? 'TIMEOUT' : 'UPSTREAM_UNREACHABLE',
      message: error && error.message ? error.message : 'Gemini models request failed',
    }
  }
  let payload = null
  try {
    payload = JSON.parse(text)
  } catch {
    payload = null
  }
  if (!upstream.ok) {
    const invalid = upstream.status === 400 || upstream.status === 401 || upstream.status === 403
    const upstreamMessage = payload && payload.error && typeof payload.error.message === 'string'
      ? payload.error.message.slice(0, 200)
      : ''
    return {
      ok: false,
      code: invalid ? 'INVALID_KEY' : `UPSTREAM_HTTP_${upstream.status}`,
      status: upstream.status,
      message: upstreamMessage || `Gemini API returned HTTP ${upstream.status}`,
    }
  }
  if (!payload || typeof payload !== 'object') return { ok: false, code: 'EMPTY_RESPONSE', message: '' }
  return { ok: true, ...normalizeGeminiModels(payload) }
}

function geminiStatusCacheFile() {
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'plugins', 'minimax-quota', 'gemini-status-cache.json')
}

function geminiStatusFingerprint(apiKey, endpoint) {
  // The cache never stores the API key; this digest only invalidates it when
  // the key or endpoint changes. Do not return it to the browser.
  return crypto.createHash('sha256').update(String(endpoint)).update('\0').update(String(apiKey)).digest('hex')
}

function cachedGeminiModels(value) {
  const models = []
  for (const item of Array.isArray(value) ? value : []) {
    if (!isPlainRecord(item)) continue
    const id = normalizeGeminiModelId(item.id)
    if (!id) continue
    models.push({
      id,
      displayName: typeof item.displayName === 'string' && item.displayName ? item.displayName.slice(0, 200) : id,
      inputTokenLimit: positiveNumberOrNull(item.inputTokenLimit),
      outputTokenLimit: positiveNumberOrNull(item.outputTokenLimit),
    })
  }
  return models
}

function readGeminiStatusCache() {
  try {
    const doc = JSON.parse(fs.readFileSync(geminiStatusCacheFile(), 'utf8'))
    if (!isPlainRecord(doc) || doc.version !== 1 || typeof doc.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(doc.fingerprint)) return null
    const models = cachedGeminiModels(doc.models)
    return {
      version: 1,
      fingerprint: doc.fingerprint,
      ok: doc.ok === true && models.length > 0,
      models,
      total: Number.isFinite(doc.total) && doc.total >= models.length ? doc.total : models.length,
      fetchedAt: Number.isFinite(doc.fetchedAt) && doc.fetchedAt > 0 ? doc.fetchedAt : 0,
      lastAttemptAt: Number.isFinite(doc.lastAttemptAt) && doc.lastAttemptAt > 0 ? doc.lastAttemptAt : 0,
      code: typeof doc.code === 'string' ? doc.code : '',
      status: Number.isFinite(doc.status) ? doc.status : undefined,
      message: typeof doc.message === 'string' ? doc.message.slice(0, 200) : '',
    }
  } catch {
    return null
  }
}

function writeGeminiStatusCache(entry) {
  try {
    const file = geminiStatusCacheFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify(entry, null, 2)}\n`, 'utf8')
  } catch {}
}

async function readGeminiModelsCached(apiKey, endpoint, options = {}) {
  const force = options && options.force === true
  const fingerprint = geminiStatusFingerprint(apiKey, endpoint)
  const cached = readGeminiStatusCache()
  const matches = Boolean(cached && cached.fingerprint === fingerprint)
  // A normal open reads only the local cache. A cold start, a previous error
  // for this key/endpoint, or an explicit refresh reaches the upstream API.
  if (!force && matches && cached.ok) {
    return {
      ok: true, models: cached.models, total: cached.total, fetchedAt: cached.fetchedAt,
      fromCache: true, cacheState: 'hit',
    }
  }
  const reader = typeof options.reader === 'function' ? options.reader : readGeminiModels
  const result = await reader(apiKey, endpoint)
  const now = Date.now()
  if (result.ok) {
    const models = cachedGeminiModels(result.models)
    const total = Number.isFinite(result.total) && result.total >= models.length ? result.total : models.length
    if (models.length > 0) {
      writeGeminiStatusCache({ version: 1, fingerprint, ok: true, models, total, fetchedAt: now, lastAttemptAt: now })
      return { ok: true, models, total, fetchedAt: now, fromCache: false, cacheState: 'refreshed' }
    }
  }
  const fallback = matches ? cached.models : []
  const fallbackTotal = matches && cached.total >= fallback.length ? cached.total : fallback.length
  const failure = result.ok
    ? { ok: false, code: 'EMPTY_RESPONSE', message: 'Gemini returned no text-generation models' }
    : result
  if (fallback.length > 0) {
    writeGeminiStatusCache({
      version: 1, fingerprint, ok: false, models: fallback, total: fallbackTotal,
      fetchedAt: matches ? cached.fetchedAt : 0, lastAttemptAt: now,
      code: failure.code || 'UPSTREAM_ERROR', status: failure.status, message: failure.message || '',
    })
  } else {
    try { fs.rmSync(geminiStatusCacheFile(), { force: true }) } catch {}
  }
  return {
    ...failure, ok: false, models: [], cachedModels: fallback, total: fallbackTotal,
    fetchedAt: now, fromCache: false, cacheState: fallback.length > 0 ? 'stale' : 'error',
  }
}

/* ------------------------------------------------------------------ Gemini free-tier limits (Cloud Quotas) */

const GEMINI_FREE_TIER_QUOTA_FIELDS = [
  { field: 'rpm', pattern: /^GenerateRequestsPerMinutePerProjectPerModel.*FreeTier$/i },
  { field: 'tpm', pattern: /^GenerateContentInputTokensPerModelPerMinute.*FreeTier$/i },
  { field: 'rpd', pattern: /^GenerateRequestsPerDayPerProjectPerModel.*FreeTier$/i },
  { field: 'tpd', pattern: /^GenerateContentInputTokensPerModelPerDay.*FreeTier$/i },
]
const googleTokenCache = new Map()
const geminiQuotaCache = new Map()

function quotaLimitNumber(raw) {
  if (raw === undefined || raw === null || raw === '') return null
  const value = Number(raw)
  if (!Number.isFinite(value)) return null
  if (value === -1) return -1 // Cloud Quotas uses -1 for "unlimited".
  return value >= 0 ? value : null
}

/** Keep only model-level free-tier ceilings; usage numbers are not part of this payload. */
export function normalizeGeminiQuotaLimits(quotaInfos) {
  const list = Array.isArray(quotaInfos) ? quotaInfos : []
  const rows = new Map()
  for (const info of list) {
    if (!info || typeof info.quotaId !== 'string') continue
    const spec = GEMINI_FREE_TIER_QUOTA_FIELDS.find((item) => item.pattern.test(info.quotaId))
    if (!spec) continue
    const entries = Array.isArray(info.dimensionsInfos) ? info.dimensionsInfos : []
    for (const entry of entries) {
      const model = entry && entry.dimensions && typeof entry.dimensions.model === 'string' ? entry.dimensions.model.trim() : ''
      if (!model || model.length > 200) continue
      const value = quotaLimitNumber(entry.details ? entry.details.value : null)
      if (value === null) continue
      let row = rows.get(model)
      if (!row) {
        row = { model, rpm: null, tpm: null, rpd: null, tpd: null }
        rows.set(model, row)
      }
      row[spec.field] = value
    }
  }
  return [...rows.values()].sort((a, b) => a.model.localeCompare(b.model))
}

function googleServiceFingerprint(account) {
  return crypto.createHash('sha256').update(String(account.private_key)).digest('hex').slice(0, 16)
}

async function resolveGeminiQuotaAccount(ctx, credentialRef) {
  let resolved = null
  try {
    resolved = await ctx.credentials.resolve(credentialRef)
  } catch {}
  const value = resolved ? resolved.value : null
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
    return { ok: false, code: 'QUOTA_KEY_MISSING' }
  }
  let account = null
  try {
    account = typeof value === 'string' ? JSON.parse(value.trim()) : value
  } catch {
    return { ok: false, code: 'QUOTA_KEY_INVALID' }
  }
  if (!account || typeof account !== 'object'
    || (account.type !== undefined && account.type !== 'service_account')
    || typeof account.client_email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.client_email)
    || typeof account.project_id !== 'string' || !/^[A-Za-z0-9._:-]{1,100}$/.test(account.project_id)
    || typeof account.private_key !== 'string' || !/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(account.private_key)) {
    return { ok: false, code: 'QUOTA_KEY_INVALID' }
  }
  return { ok: true, account }
}

function googleAssertion(account) {
  const now = Math.floor(Date.now() / 1000)
  const encode = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
  const header = encode({ alg: 'RS256', typ: 'JWT' })
  const claims = encode({
    iss: account.client_email,
    scope: GOOGLE_CLOUD_PLATFORM_SCOPE,
    aud: GOOGLE_OAUTH_TOKEN_ENDPOINT,
    iat: now - 30,
    exp: now + 3600,
  })
  const unsigned = `${header}.${claims}`
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(account.private_key).toString('base64url')
  return `${unsigned}.${signature}`
}

function googleErrorDetail(payload, fallback) {
  if (payload && typeof payload === 'object') {
    let candidate = payload.error_description
    if (!candidate && typeof payload.error === 'string') candidate = payload.error
    if (!candidate && payload.error && typeof payload.error === 'object') candidate = payload.error.message
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().slice(0, 300)
  }
  return fallback
}

function googleTransportFailure(error) {
  const aborted = error && (error.name === 'AbortError' || error.name === 'TimeoutError')
  return {
    ok: false,
    code: aborted ? 'QUOTA_TIMEOUT' : 'QUOTA_UNREACHABLE',
    message: error && error.message ? String(error.message).slice(0, 200) : '',
  }
}

async function readGoogleAccessToken(account) {
  const cacheKey = `${account.client_email}|${googleServiceFingerprint(account)}`
  const cached = googleTokenCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now() + 30000) return { ok: true, token: cached.token }
  let assertion = ''
  try {
    assertion = googleAssertion(account)
  } catch {
    return { ok: false, code: 'QUOTA_KEY_INVALID' }
  }
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  }).toString()
  let response = null
  try {
    response = await fetchTextForGemini(
      GOOGLE_OAUTH_TOKEN_ENDPOINT,
      { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      REQUEST_TIMEOUT_MS,
      { method: 'POST', body },
    )
  } catch (error) {
    return googleTransportFailure(error)
  }
  let payload = null
  try {
    payload = JSON.parse(response.text)
  } catch {}
  const token = payload && typeof payload.access_token === 'string' ? payload.access_token : ''
  if (!response.ok || !token) {
    return {
      ok: false,
      code: 'QUOTA_AUTH_FAILED',
      status: response.status,
      message: googleErrorDetail(payload, `OAuth token endpoint returned HTTP ${response.status}`),
    }
  }
  const expiresIn = Number(payload.expires_in)
  const lifetimeMs = (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600) * 1000
  googleTokenCache.set(cacheKey, { token, expiresAt: Date.now() + lifetimeMs })
  return { ok: true, token }
}

async function readGeminiQuotaInfos(projectId, accessToken) {
  const quotaInfos = []
  let pageToken = ''
  for (let page = 0; page < 20; page++) {
    const url = `${GOOGLE_CLOUD_QUOTA_API}/projects/${encodeURIComponent(projectId)}/locations/global/services/${GEMINI_QUOTA_SERVICE}/quotaInfos`
      + `?pageSize=1000${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`
    let response = null
    try {
      response = await fetchTextForGemini(url, { accept: 'application/json', authorization: `Bearer ${accessToken}` }, REQUEST_TIMEOUT_MS)
    } catch (error) {
      return googleTransportFailure(error)
    }
    let payload = null
    try {
      payload = JSON.parse(response.text)
    } catch {}
    if (!response.ok) {
      const forbidden = response.status === 401 || response.status === 403
      return {
        ok: false,
        code: forbidden ? 'QUOTA_PERMISSION_DENIED' : `QUOTA_HTTP_${response.status}`,
        status: response.status,
        message: googleErrorDetail(payload, `Cloud Quotas returned HTTP ${response.status}`),
      }
    }
    if (!payload || typeof payload !== 'object') return { ok: false, code: 'QUOTA_BAD_RESPONSE' }
    if (Array.isArray(payload.quotaInfos)) quotaInfos.push(...payload.quotaInfos)
    if (typeof payload.nextPageToken !== 'string' || !payload.nextPageToken) break
    pageToken = payload.nextPageToken
  }
  return { ok: true, quotaInfos }
}

async function readGeminiQuotaLimits(ctx, credentialRef, options) {
  try {
    const resolved = await resolveGeminiQuotaAccount(ctx, credentialRef)
    if (!resolved.ok) return resolved
    const account = resolved.account
    const projectId = account.project_id
    const cacheKey = `${projectId}|${account.client_email}|${googleServiceFingerprint(account)}`
    const cached = geminiQuotaCache.get(cacheKey)
    if (!(options && options.force) && cached && Date.now() - cached.fetchedAt < GEMINI_QUOTA_CACHE_MS) {
      return { ok: true, projectId, source: 'Google Cloud Quotas', fetchedAt: cached.fetchedAt, freeTier: cached.freeTier, cached: true }
    }
    const tokenResult = await readGoogleAccessToken(account)
    if (!tokenResult.ok) return { ...tokenResult, projectId }
    const infosResult = await readGeminiQuotaInfos(projectId, tokenResult.token)
    if (!infosResult.ok) return { ...infosResult, projectId }
    const freeTier = normalizeGeminiQuotaLimits(infosResult.quotaInfos)
    if (freeTier.length === 0) return { ok: false, code: 'QUOTA_EMPTY', projectId }
    const fetchedAt = Date.now()
    geminiQuotaCache.set(cacheKey, { fetchedAt, freeTier })
    return { ok: true, projectId, source: 'Google Cloud Quotas', fetchedAt, freeTier }
  } catch (error) {
    return { ok: false, code: 'QUOTA_INTERNAL', message: error && error.message ? String(error.message).slice(0, 200) : '' }
  }
}

async function handleGeminiStatus(ctx, credentialRef, endpoint, fallbackModel, quotaCredentialRef, req, res) {
  if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res)
  try {
    let force = false
    try {
      force = new URL(req.url || '/', 'http://localhost').searchParams.get('refresh') === '1'
    } catch {}
    const quotaPromise = readGeminiQuotaLimits(ctx, quotaCredentialRef, { force })
    const visibility = await readGeminiVisibility(ctx, { force })
    let masked = null
    try {
      const info = await ctx.credentials.describe(credentialRef)
      masked = info && typeof info.masked === 'string' && info.masked.length > 0 ? info.masked : null
    } catch {}
    let resolved = null
    try {
      resolved = await ctx.credentials.resolve(credentialRef)
    } catch {}
    const apiKey = resolved && typeof resolved.value === 'string' ? resolved.value.trim() : ''
    const selectedModel = readGeminiSelection(fallbackModel)
    const base = { ok: true, masked, selectedModel, ...visibility }
    if (!apiKey) {
      const quotaLimits = await quotaPromise
      sendJson(res, 200, {
        ...base,
        quotaSupported: Boolean(quotaLimits && quotaLimits.ok),
        quotaLimits,
        configured: false,
        verified: false,
        code: 'MISSING_CREDENTIAL',
        models: [],
        modelCount: 0,
        totalModelCount: 0,
        fetchedAt: Date.now(),
      })
      return
    }
    const [result, quotaLimits] = await Promise.all([readGeminiModelsCached(apiKey, endpoint, { force }), quotaPromise])
    const withQuota = { ...base, quotaSupported: Boolean(quotaLimits && quotaLimits.ok), quotaLimits }
    if (!result.ok) {
      const cachedModels = Array.isArray(result.cachedModels) ? result.cachedModels : []
      sendJson(res, 200, {
        ...withQuota,
        configured: true,
        verified: false,
        code: result.code,
        status: result.status,
        message: result.message || '',
        models: cachedModels,
        modelCount: cachedModels.length,
        totalModelCount: result.total || cachedModels.length,
        fetchedAt: Date.now(),
        modelSource: cachedModels.length > 0 ? 'cache' : 'upstream',
        cacheState: result.cacheState || 'error',
      })
      return
    }
    sendJson(res, 200, {
      ...withQuota,
      configured: true,
      verified: true,
      models: result.models,
      modelCount: result.models.length,
      totalModelCount: result.total,
      fetchedAt: result.fetchedAt || Date.now(),
      modelSource: result.fromCache ? 'cache' : 'upstream',
      cacheState: result.cacheState || (result.fromCache ? 'hit' : 'refreshed'),
    })
  } catch (error) {
    sendJson(res, 500, { ok: false, code: 'INTERNAL', message: error && error.message ? error.message : String(error) })
  }
}

async function handleModelVisibilityStatus(ctx, providerName, req, res) {
  if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res)
  if (!visibilityProvider(providerName)) {
    sendJson(res, 400, { ok: false, code: 'UNKNOWN_PROVIDER', message: 'Unknown model visibility provider' })
    return
  }
  let force = false
  try {
    force = new URL(req.url || '/', 'http://localhost').searchParams.get('refresh') === '1'
  } catch {}
  const visibility = await readModelVisibility(ctx, providerName, { force })
  sendJson(res, 200, { ok: true, ...visibility })
}

async function handleModelVisibility(ctx, providerName, req, res) {
  if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
  const cfg = visibilityProvider(providerName)
  if (!cfg) {
    sendJson(res, 400, { ok: false, code: 'UNKNOWN_PROVIDER', message: 'Unknown model visibility provider' })
    return
  }
  let body = null
  try {
    body = await readJsonBody(req)
  } catch {
    sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
    return
  }
  const requested = body && Array.isArray(body.models) ? body.models : []
  const ids = []
  for (const value of requested) {
    const id = normalizeGeminiModelId(value)
    if (!id || ids.includes(id)) {
      sendJson(res, 400, { ok: false, code: 'INVALID_MODELS', message: 'Choose at least one valid model without duplicates' })
      return
    }
    ids.push(id)
  }
  if (ids.length === 0) {
    sendJson(res, 400, { ok: false, code: 'INVALID_MODELS', message: 'Choose at least one model' })
    return
  }
  try {
    const editor = optionalService(ctx, 'configEditor')
    const llm = optionalService(ctx, 'llm')
    if (!editor || typeof editor.edit !== 'function' || typeof editor.entries !== 'function'
      || !llm || typeof llm.listModels !== 'function') {
      sendJson(res, 503, { ok: false, code: 'VISIBILITY_UNAVAILABLE', message: 'The DSH model catalog or configuration editor is unavailable' })
      return
    }
    const entry = findModelProviderEntry(editor, cfg)
    if (!entry) {
      sendJson(res, 503, { ok: false, code: 'VISIBILITY_UNAVAILABLE', message: `The ${cfg.entryId} provider entry was not found` })
      return
    }
    const live = await readInstalledModelChoices(ctx, cfg)
    if (!live.ok) {
      sendJson(res, 503, { ok: false, code: 'CATALOG_UNAVAILABLE', message: live.message })
      return
    }
    const stored = readModelVisibilityState(providerName)
    const explicit = readConfiguredModelState(entry, cfg)
    const availableModels = collectAvailableModelChoices(cfg, live, stored, explicit)
    const allowed = new Set(availableModels.map((item) => item.id))
    if (!ids.every((id) => allowed.has(id))) {
      sendJson(res, 400, { ok: false, code: 'INVALID_MODELS', message: `A chosen model is not present in the installed ${cfg.providerId} provider catalog` })
      return
    }
    const availableIds = availableModels.map((item) => item.id)
    const rawOverrides = filterOverrideCache(mergeOverrideMaps(stored.overrides, explicit.overrides), availableIds)
    // Cache the full catalog before narrowing the provider, so unchecked models
    // remain available for re-selection after the live catalog contains only the subset.
    try {
      writeModelVisibilityState(providerName, availableModels, ids, rawOverrides, { lastVerifiedAt: Date.now() })
    } catch (error) {
      sendJson(res, 500, { ok: false, code: 'STATE_WRITE_FAILED', message: error && error.message ? String(error.message).slice(0, 200) : '' })
      return
    }
    const restoreVisibilityCache = () => {
      try {
        writeModelVisibilityState(providerName, availableModels, explicit.ids || stored.selected, rawOverrides, {
          refreshError: stored.refreshError, lastError: stored.lastError, lastVerifiedAt: stored.lastVerifiedAt,
        })
      } catch {}
    }
    const restoreProviderConfig = async () => {
      try {
        await editor.edit(entry, (current) => {
          const next = structuredClone(current && typeof current === 'object' && !Array.isArray(current) ? current : {})
          if (cfg.kind === 'minimax-overrides') {
            next.modelOverrides = Array.isArray(explicit.raw) ? structuredClone(explicit.raw) : []
            return next
          }
          const providers = isPlainRecord(next.providers) ? next.providers : {}
          const target = isPlainRecord(providers[cfg.providerId]) ? providers[cfg.providerId] : {}
          if (Array.isArray(explicit.raw)) target.models = structuredClone(explicit.raw)
          else delete target.models
          providers[cfg.providerId] = target
          next.providers = providers
          return next
        })
      } catch {}
    }
    try {
      await editor.edit(entry, (current) => {
        const next = structuredClone(current && typeof current === 'object' && !Array.isArray(current) ? current : {})
        if (cfg.kind === 'minimax-overrides') {
          const previous = new Map()
          for (const row of Array.isArray(next.modelOverrides) ? next.modelOverrides : []) {
            const id = normalizeGeminiModelId(row && row.id)
            if (id && isPlainRecord(row)) previous.set(id, row)
          }
          for (const [id, row] of Object.entries(mergeOverrideMaps(rawOverrides))) {
            if (!previous.has(id)) previous.set(id, row)
          }
          next.modelOverrides = ids.map((id) => previous.has(id) ? structuredClone(previous.get(id)) : { id })
          return next
        }
        const providers = isPlainRecord(next.providers) ? next.providers : {}
        const target = isPlainRecord(providers[cfg.providerId]) ? providers[cfg.providerId] : {}
        const previous = new Map()
        for (const item of Array.isArray(target.models) ? target.models : []) {
          if (isPlainRecord(item) && typeof item.id === 'string') previous.set(item.id, item)
        }
        for (const [id, item] of Object.entries(mergeOverrideMaps(rawOverrides))) {
          if (!previous.has(id)) previous.set(id, item)
        }
        target.models = ids.map((id) => {
          const old = previous.get(id)
          return old ? structuredClone(old) : { id }
        })
        providers[cfg.providerId] = target
        next.providers = providers
        return next
      })
    } catch (error) {
      restoreVisibilityCache()
      sendJson(res, 500, { ok: false, code: 'VISIBILITY_UPDATE_FAILED', message: error && error.message ? String(error.message).slice(0, 300) : '' })
      return
    }
    const maxAttempts = cfg.kind === 'minimax-overrides' ? 80 : 30
    const delayMs = cfg.kind === 'minimax-overrides' ? 150 : 100
    let updated = null
    let actualIds = []
    const expected = new Set(ids)
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      updated = await readInstalledModelChoices(ctx, cfg)
      actualIds = updated.ok ? updated.models.map((item) => item.id) : []
      if (updated.ok && actualIds.length === expected.size && actualIds.every((id) => expected.has(id))) break
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
    if (!updated || !updated.ok || actualIds.length !== expected.size || !actualIds.every((id) => expected.has(id))) {
      await restoreProviderConfig()
      restoreVisibilityCache()
      sendJson(res, 502, {
        ok: false,
        code: 'VISIBILITY_VERIFY_FAILED',
        message: `Expected ${ids.length} visible models, found ${actualIds.length}`,
      })
      return
    }
    sendJson(res, 200, {
      ok: true,
      provider: providerName,
      saved: true,
      visibleModels: actualIds,
      availableModels,
      visibilitySupported: true,
      visibilityExplicit: true,
    })
  } catch (error) {
    sendJson(res, 500, { ok: false, code: 'INTERNAL', message: error && error.message ? String(error.message).slice(0, 300) : '' })
  }
}

async function handleGeminiVisibleModels(ctx, req, res) {
  return handleModelVisibility(ctx, 'google', req, res)
}

async function handleGeminiModel(ctx, credentialRef, endpoint, req, res) {
  if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
  let body = null
  try {
    body = await readJsonBody(req)
  } catch {
    sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
    return
  }
  const model = body && typeof body.model === 'string' ? body.model.trim() : ''
  if (!model || model.length > 200 || !/^[A-Za-z0-9._-]+$/.test(model)) {
    sendJson(res, 400, { ok: false, code: 'INVALID_MODEL' })
    return
  }
  try {
    let resolved = null
    try {
      resolved = await ctx.credentials.resolve(credentialRef)
    } catch {}
    const apiKey = resolved && typeof resolved.value === 'string' ? resolved.value.trim() : ''
    if (!apiKey) {
      sendJson(res, 400, { ok: false, code: 'GEMINI_KEY_REQUIRED' })
      return
    }
    const result = await readGeminiModels(apiKey, endpoint)
    if (!result.ok) {
      sendJson(res, result.code === 'INVALID_KEY' ? 400 : 502, {
        ok: false,
        code: result.code,
        status: result.status,
        message: result.message || '',
      })
      return
    }
    if (!result.models.some((item) => item.id === model)) {
      sendJson(res, 400, { ok: false, code: 'MODEL_NOT_AVAILABLE', message: 'The model is not offered for this Gemini key' })
      return
    }
    try {
      writeGeminiSelection(model)
    } catch (error) {
      sendJson(res, 500, { ok: false, code: 'STATE_WRITE_FAILED', message: error && error.message ? error.message : String(error) })
      return
    }
    sendJson(res, 200, { ok: true, saved: true, selectedModel: model })
  } catch (error) {
    sendJson(res, 500, { ok: false, code: 'INTERNAL', message: error && error.message ? error.message : String(error) })
  }
}

async function handleQianfan(ctx, credentialRef, endpoint, req, res) {
  if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res)
  try {
    const resolved = await ctx.credentials.resolve(credentialRef)
    const cookie = resolved && typeof resolved.value === 'string' ? resolved.value.trim() : ''
    if (!cookie) {
      sendJson(res, 503, { ok: false, code: 'QIANFAN_COOKIE_REQUIRED' })
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    let upstream
    let text
    try {
      upstream = await fetch(endpoint, {
        method: 'GET',
        redirect: 'manual',
        headers: {
          cookie,
          accept: 'application/json, text/plain, */*',
          'x-requested-with': 'XMLHttpRequest',
          referer: QIANFAN_PAGE,
          origin: QIANFAN_ORIGIN,
          'user-agent': QIANFAN_UA,
        },
        signal: controller.signal,
      })
      text = await upstream.text()
    } catch (error) {
      const aborted = error && (error.name === 'AbortError' || error.name === 'TimeoutError')
      sendJson(res, aborted ? 504 : 502, {
        ok: false,
        code: aborted ? 'TIMEOUT' : 'UPSTREAM_UNREACHABLE',
        message: error && error.message ? error.message : 'Qianfan quota request failed',
      })
      return
    } finally {
      clearTimeout(timer)
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      sendJson(res, 401, { ok: false, code: 'QIANFAN_COOKIE_EXPIRED' })
      return
    }
    let payload = null
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
    if (!payload) {
      const authy = upstream.status === 401 || upstream.status === 403 || upstream.status === 200
      if (authy) sendJson(res, 401, { ok: false, code: 'QIANFAN_COOKIE_EXPIRED', status: upstream.status })
      else sendJson(res, 502, { ok: false, code: `UPSTREAM_HTTP_${upstream.status}`, status: upstream.status })
      return
    }
    if (payload.success === true) {
      const normalized = normalizeQianfanResource(payload)
      if (!normalized) {
        sendJson(res, 200, { ok: false, code: 'QIANFAN_NO_PLAN' })
        return
      }
      sendJson(res, 200, { ok: true, fetchedAt: Date.now(), ...normalized })
      return
    }
    const rawCode = payload.code || payload.errorCode || payload.message || 'unknown'
    const rawMessage = payload.message || payload.msg || payload.error_msg || ''
    const authy = upstream.status === 401 || upstream.status === 403 || /auth|login|session|token/i.test(`${rawCode} ${rawMessage}`)
    sendJson(res, authy ? 401 : 502, {
      ok: false,
      code: authy ? 'QIANFAN_COOKIE_EXPIRED' : 'QIANFAN_API_ERROR',
      status: upstream.status,
      message: rawMessage || String(rawCode),
    })
  } catch (error) {
    sendJson(res, 500, { ok: false, code: 'INTERNAL', message: error && error.message ? error.message : String(error) })
  }
}

async function handleQianfanCookie(ctx, credentialRef, req, res) {
  const method = req.method || 'GET'
  if (method === 'DELETE') {
    try {
      await ctx.credentials.unset(credentialRef)
      sendJson(res, 200, { ok: true, configured: false })
    } catch (error) {
      sendJson(res, 500, { ok: false, code: 'INTERNAL', message: error && error.message ? error.message : String(error) })
    }
    return
  }
  if (method !== 'POST') return methodNotAllowed(res, 'POST, DELETE')
  try {
    const body = await readJsonBody(req)
    const cookie = normalizeCookieInput(body && body.cookie)
    if (!cookie || cookie.length < 8 || cookie.length > 60000 || !cookie.includes('=') || /[\r\n]/.test(cookie)) {
      sendJson(res, 400, { ok: false, code: 'INVALID_COOKIE' })
      return
    }
    await ctx.credentials.set(credentialRef, cookie)
    sendJson(res, 200, { ok: true, configured: true })
  } catch (error) {
    if (error && error.code === 'BODY_TOO_LARGE') {
      sendJson(res, 413, { ok: false, code: 'BODY_TOO_LARGE' })
      return
    }
    sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
  }
}

/* ------------------------------------------------------------------ subscription key management */

export function normalizeSubscriptionKey(raw) {
  const value = String(raw ?? '').trim()
  if (!value || value.length < 8 || value.length > 4000) return null
  if (/\s/.test(value) || /[\r\n]/.test(value)) return null
  return value
}

async function verifyMinimaxSubscriptionKey(apiKey, endpoint) {
  try {
    const response = await fetch(endpoint, {
      headers: { accept: 'application/json', authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(12000),
    })
    const text = await response.text()
    let payload = null
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
    if (!response.ok) {
      return {
        verified: false,
        code: response.status === 401 || response.status === 403 ? 'INVALID_KEY' : `UPSTREAM_HTTP_${response.status}`,
        message: `MiniMax quota endpoint returned HTTP ${response.status}`,
      }
    }
    const statusCode = payload && payload.base_resp ? payload.base_resp.status_code : undefined
    if (Number(statusCode) !== 0) {
      return {
        verified: false,
        code: statusCode === 1016 || statusCode === 1003 ? 'INVALID_KEY' : 'UPSTREAM_STATUS',
        message: payload && payload.base_resp && payload.base_resp.status_msg ? payload.base_resp.status_msg : 'MiniMax quota query was not accepted',
      }
    }
    const quota = normalizeQuota(payload)
    if (!quota) return { verified: false, code: 'EMPTY_RESPONSE', message: 'MiniMax returned no quota windows' }
    return { verified: true, code: null, message: null, quota }
  } catch (error) {
    const timeout = error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return {
      verified: false,
      code: timeout ? 'TIMEOUT' : 'UPSTREAM_UNREACHABLE',
      message: error && error.message ? error.message : String(error),
    }
  }
}

async function verifyQianfanSubscriptionKey(apiKey, modelsEndpoint) {
  try {
    const response = await fetch(modelsEndpoint, {
      headers: { accept: 'application/json', authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(12000),
    })
    const text = await response.text()
    let payload = null
    try {
      payload = JSON.parse(text)
    } catch {
      payload = null
    }
    if (!response.ok) {
      return {
        verified: false,
        code: response.status === 401 || response.status === 403 ? 'INVALID_KEY' : `UPSTREAM_HTTP_${response.status}`,
        message: `Qianfan Token Plan endpoint returned HTTP ${response.status}`,
      }
    }
    const list = payload && Array.isArray(payload.data) ? payload.data : Array.isArray(payload) ? payload : null
    if (!list) return { verified: false, code: 'UNEXPECTED_RESPONSE', message: 'Qianfan Token Plan returned no model list' }
    return { verified: true, code: null, message: null }
  } catch (error) {
    const timeout = error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    return {
      verified: false,
      code: timeout ? 'TIMEOUT' : 'UPSTREAM_UNREACHABLE',
      message: error && error.message ? error.message : String(error),
    }
  }
}

async function describeCredential(ctx, ref) {
  try {
    const info = await ctx.credentials.describe(ref)
    return {
      configured: Boolean(info && info.configured),
      masked: info && typeof info.masked === 'string' && info.masked.length > 0 ? info.masked : null,
    }
  } catch {
    return { configured: false, masked: null }
  }
}

async function handleCredentials(ctx, refs, endpoints, req, res) {
  const method = req.method || 'GET'
  if (method === 'GET') {
    const [minimax, qianfan, qianfanCookie] = await Promise.all([
      describeCredential(ctx, refs.minimax),
      describeCredential(ctx, refs.qianfan),
      describeCredential(ctx, refs.qianfanCookie),
    ])
    sendJson(res, 200, { ok: true, minimax, qianfan, qianfanCookie })
    return
  }
  if (method !== 'POST' && method !== 'DELETE') return methodNotAllowed(res, 'GET, POST, DELETE')
  let body = null
  try {
    body = await readJsonBody(req)
  } catch (error) {
    if (error && error.code === 'BODY_TOO_LARGE') {
      sendJson(res, 413, { ok: false, code: 'BODY_TOO_LARGE' })
      return
    }
    sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
    return
  }
  const provider = body && body.provider
  if (provider !== 'minimax' && provider !== 'qianfan') {
    sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
    return
  }
  const ref = provider === 'minimax' ? refs.minimax : refs.qianfan
  try {
    if (method === 'DELETE') {
      await ctx.credentials.unset(ref)
      sendJson(res, 200, { ok: true, cleared: true })
      return
    }
    const apiKey = normalizeSubscriptionKey(body.apiKey)
    if (!apiKey) {
      sendJson(res, 400, { ok: false, code: 'INVALID_KEY' })
      return
    }
    if (provider === 'minimax' && !apiKey.startsWith('sk-cp-')) {
      sendJson(res, 400, { ok: false, code: 'NOT_SUBSCRIPTION_KEY' })
      return
    }
    await ctx.credentials.set(ref, apiKey)
    const verification = provider === 'minimax'
      ? await verifyMinimaxSubscriptionKey(apiKey, endpoints.minimax)
      : await verifyQianfanSubscriptionKey(apiKey, endpoints.qianfanModels)
    sendJson(res, 200, {
      ok: true,
      saved: true,
      verified: verification.verified,
      code: verification.code || null,
      message: verification.message || null,
      ...(verification.quota ? { quota: verification.quota } : {}),
    })
  } catch (error) {
    if (error && error.code === 'BODY_TOO_LARGE') {
      sendJson(res, 413, { ok: false, code: 'BODY_TOO_LARGE' })
      return
    }
    sendJson(res, 500, { ok: false, code: 'INTERNAL', message: error && error.message ? error.message : String(error) })
  }
}

/* ------------------------------------------------------------------ browser login helper */

export function findBrowser(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') {
    try {
      if (fs.existsSync(configured.trim())) return configured.trim()
    } catch {}
  }
  for (const candidate of BROWSER_CANDIDATES) {
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch {}
  }
  return null
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = address && typeof address === 'object' ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function cookieHeaderForConsole(cookies) {
  const list = Array.isArray(cookies) ? cookies : []
  const host = 'console.bce.baidu.com'
  const parts = []
  for (const cookie of list) {
    if (!cookie || typeof cookie.name !== 'string' || typeof cookie.value !== 'string') continue
    const domain = String(cookie.domain || '').replace(/^\./, '').toLowerCase()
    if (!domain) continue
    if (host !== domain && !host.endsWith(`.${domain}`)) continue
    parts.push(`${cookie.name}=${cookie.value}`)
  }
  return parts.join('; ')
}

/** Read all cookies from the dedicated login browser through its local CDP endpoint. */
export async function readCookies(port) {
  if (typeof WebSocket !== 'function') throw new Error('WebSocket is unavailable in this runtime')
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })
  if (!response.ok) throw new Error(`CDP HTTP ${response.status}`)
  const targets = await response.json()
  const list = Array.isArray(targets) ? targets : []
  const page = list.find((target) => target && target.type === 'page' && typeof target.webSocketDebuggerUrl === 'string' && /console\.bce\.baidu\.com/.test(String(target.url || '')))
    || list.find((target) => target && target.type === 'page' && typeof target.webSocketDebuggerUrl === 'string')
  if (!page) throw new Error('CDP page target not found')

  const ws = new WebSocket(page.webSocketDebuggerUrl)
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket timeout')), 3000)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve()
      }, { once: true })
      ws.addEventListener('error', () => {
        clearTimeout(timer)
        reject(new Error('CDP WebSocket error'))
      }, { once: true })
    })
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP response timeout')), 3000)
      ws.addEventListener('message', (event) => {
        let message
        try {
          message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data))
        } catch {
          return
        }
        if (!message || message.id !== 1) return
        clearTimeout(timer)
        if (message.error) reject(new Error(message.error.message || 'CDP error'))
        else resolve(message.result)
      })
      ws.send(JSON.stringify({ id: 1, method: 'Network.getAllCookies' }))
    })
    return Array.isArray(result && result.cookies) ? result.cookies : []
  } finally {
    try {
      ws.close()
    } catch {}
  }
}

async function tryFetchConsole(cookie, endpoint) {
  const response = await fetch(endpoint, {
    method: 'GET',
    redirect: 'manual',
    headers: {
      cookie,
      accept: 'application/json, text/plain, */*',
      'x-requested-with': 'XMLHttpRequest',
      referer: QIANFAN_PAGE,
      origin: QIANFAN_ORIGIN,
      'user-agent': QIANFAN_UA,
    },
    signal: AbortSignal.timeout(8000),
  })
  if (response.status >= 300 && response.status < 400) return null
  if (!response.ok) return null
  const text = await response.text()
  try {
    const payload = JSON.parse(text)
    return payload && typeof payload === 'object' ? payload : null
  } catch {
    return null
  }
}

export function createQianfanLoginManager(ctx, options) {
  const credentialRef = options.credentialRef
  const endpoint = options.endpoint
  const browserPath = options.browserPath
  const profileDirOption = options.profileDir
  let state = { state: 'idle', code: null, message: null, startedAt: null, finishedAt: null }
  let child = null
  let generation = 0

  const snapshot = () => ({ ...state })
  function setState(patch) {
    state = { ...state, ...patch }
  }
  function isActive() {
    return state.state === 'launching' || state.state === 'waiting' || state.state === 'saving'
  }
  function killBrowser() {
    if (child && child.pid) {
      try {
        if (process.platform === 'win32') {
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        } else {
          child.kill('SIGTERM')
        }
      } catch {}
    }
    child = null
  }
  function finish(patch) {
    killBrowser()
    setState({ ...patch, finishedAt: Date.now() })
  }

  async function waitForLogin(runId, cdpPort, launched) {
    const deadline = Date.now() + LOGIN_TIMEOUT_MS
    while (generation === runId && isActive() && Date.now() < deadline) {
      if (child !== launched || launched.exitCode !== null) return
      try {
        const cookies = await readCookies(cdpPort)
        if (cookies.some((cookie) => cookie && cookie.name === 'BDUSS' && cookie.value)) {
          const header = cookieHeaderForConsole(cookies)
          if (header) {
            if (state.state !== 'saving') setState({ state: 'saving' })
            const payload = await tryFetchConsole(header, endpoint)
            if (generation !== runId) return
            if (payload && payload.success === true) {
              try {
                await ctx.credentials.set(credentialRef, header)
              } catch (error) {
                if (generation === runId) {
                  finish({ state: 'failed', code: 'SAVE_FAILED', message: error && error.message ? error.message : String(error) })
                }
                return
              }
              if (generation === runId) finish({ state: 'saved', code: null, message: null })
              return
            }
            if (state.state === 'saving') setState({ state: 'waiting' })
          }
        }
      } catch {
        // CDP or the console request is not ready yet; keep polling until the deadline.
      }
      await sleep(LOGIN_POLL_MS)
    }
    if (generation === runId && isActive()) {
      finish({ state: 'failed', code: 'LOGIN_TIMEOUT', message: 'Login timed out' })
    }
  }

  async function start() {
    if (isActive()) return { ok: true, ...snapshot() }
    const runId = ++generation
    const exe = findBrowser(browserPath)
    if (!exe) {
      setState({ state: 'failed', code: 'BROWSER_NOT_FOUND', message: 'Chrome or Edge was not found', startedAt: Date.now(), finishedAt: Date.now() })
      return { ok: false, ...snapshot() }
    }
    setState({ state: 'launching', code: null, message: null, startedAt: Date.now(), finishedAt: null })
    try {
      const port = await getFreePort()
      const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
      const profileDir = profileDirOption || path.join(dshHome, 'cache', 'minimax-quota-browser')
      fs.mkdirSync(profileDir, { recursive: true })
      const args = [
        `--user-data-dir=${profileDir}`,
        `--remote-debugging-port=${port}`,
        '--remote-debugging-address=127.0.0.1',
        '--remote-allow-origins=*',
        '--no-first-run',
        '--no-default-browser-check',
        '--new-window',
        QIANFAN_PAGE,
      ]
      const launched = spawn(exe, args, { stdio: 'ignore', detached: false, windowsHide: false })
      child = launched
      launched.once('error', () => {
        if (generation === runId && isActive() && child === launched) {
          finish({ state: 'failed', code: 'BROWSER_LAUNCH_FAILED', message: 'Browser failed to start' })
        }
      })
      launched.once('exit', () => {
        if (generation === runId && isActive() && child === launched) {
          finish({ state: 'failed', code: 'BROWSER_CLOSED', message: 'Login window was closed' })
        }
      })
      setState({ state: 'waiting' })
      void waitForLogin(runId, port, launched)
      return { ok: true, ...snapshot() }
    } catch (error) {
      finish({ state: 'failed', code: 'BROWSER_LAUNCH_FAILED', message: error && error.message ? error.message : String(error) })
      return { ok: false, ...snapshot() }
    }
  }

  function cancel() {
    if (isActive()) {
      generation += 1
      finish({ state: 'cancelled', code: 'CANCELLED', message: null })
    }
    return snapshot()
  }

  function dispose() {
    generation += 1
    killBrowser()
  }

  return { start, status: snapshot, cancel, dispose }
}

/* ------------------------------------------------------------------ official OAuth sign-in helper */

function safeOAuthError(error) {
  const raw = error && typeof error.message === 'string' ? error.message : String(error || '')
  const text = raw.replace(/\s+/g, ' ').trim().slice(0, 300)
  return text
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,})\b/g, '[redacted]')
    || 'Sign-in failed'
}

/**
 * Drive one DSH authorization flow at a time and expose its notices/prompts to
 * the browser half. The credential itself is written by the provider flow into
 * the DSH credential store; this manager only relays prompts and state.
 */
export function createOAuthLoginManager(ctx, authorization, providers) {
  let active = null
  let promptSeq = 0
  let state = {
    status: 'idle',
    provider: null,
    method: null,
    notices: [],
    prompt: null,
    error: null,
    updatedAt: Date.now(),
  }

  const snapshotState = () => ({
    status: state.status,
    provider: state.provider,
    method: state.method,
    notices: state.notices.map((notice) => ({ ...notice })),
    prompt: state.prompt
      ? {
          id: state.prompt.id,
          kind: state.prompt.kind,
          message: state.prompt.message,
          placeholder: state.prompt.placeholder || null,
          options: state.prompt.options ? state.prompt.options.map((option) => ({ ...option })) : null,
        }
      : null,
    error: state.error,
    updatedAt: state.updatedAt,
  })

  function setState(patch) {
    state = { ...state, ...patch, updatedAt: Date.now() }
  }

  function abortError() {
    const error = new Error('prompt withdrawn')
    error.name = 'AbortError'
    return error
  }

  function settlePrompt(run, settle) {
    if (!run || !run.promptId) return
    const id = run.promptId
    const resolve = run.promptResolve
    const reject = run.promptReject
    const cleanup = run.promptAbortCleanup
    run.promptId = null
    run.promptResolve = null
    run.promptReject = null
    run.promptAbortCleanup = null
    try {
      if (cleanup) cleanup()
    } catch {}
    if (state.prompt && state.prompt.id === id) setState({ prompt: null })
    try {
      if (settle && settle.ok) resolve(settle.value)
      else reject(abortError())
    } catch {}
  }

  async function providerViews() {
    const views = []
    for (const provider of providers) {
      const key = `llm-pi-ai/${provider.id}`
      let available = false
      let label = provider.displayName || provider.id
      try {
        const entry = typeof authorization.describe === 'function' ? authorization.describe(key) : undefined
        if (entry) {
          available = true
          if (typeof entry.label === 'string' && entry.label.length > 0) label = entry.label
        }
      } catch {}
      let configured = false
      try {
        const info = await ctx.credentials.describeRecord(key)
        configured = Boolean(info && info.configured)
      } catch {}
      views.push({ id: provider.id, label, available, configured })
    }
    return views
  }

  async function status() {
    return { ok: true, ...snapshotState(), providers: await providerViews() }
  }

  async function start(providerId, method = 'oauth') {
    if (active) return { ok: false, code: 'ALREADY_IN_FLIGHT', state: snapshotState() }
    const provider = providers.find((item) => item.id === providerId)
    if (!provider) return { ok: false, code: 'UNKNOWN_PROVIDER', state: snapshotState() }
    const key = `llm-pi-ai/${provider.id}`
    let entry
    try {
      entry = typeof authorization.describe === 'function' ? authorization.describe(key) : undefined
    } catch {}
    if (!entry) return { ok: false, code: 'OAUTH_FLOW_MISSING', state: snapshotState() }
    const methods = Array.isArray(entry.methods) ? entry.methods : []
    if (!methods.some((candidate) => candidate && candidate.id === method)) {
      return { ok: false, code: 'UNKNOWN_METHOD', state: snapshotState() }
    }
    const controller = new AbortController()
    const run = {
      key,
      provider: provider.id,
      controller,
      promptId: null,
      promptResolve: null,
      promptReject: null,
      promptAbortCleanup: null,
      cancelRequested: false,
    }
    active = run
    setState({ status: 'running', provider: provider.id, method, notices: [], prompt: null, error: null })

    const interaction = {
      notify(notice) {
        if (active !== run) return
        const value = notice && typeof notice === 'object' ? notice : {}
        const normalized = { message: String(value.message || '') }
        if (typeof value.url === 'string' && value.url.length > 0) normalized.url = value.url
        if (typeof value.code === 'string' && value.code.length > 0) normalized.code = value.code
        setState({ notices: [...state.notices, normalized].slice(-8) })
      },
      prompt(question) {
        if (active !== run) return Promise.reject(abortError())
        const value = question && typeof question === 'object' ? question : {}
        return new Promise((resolve, reject) => {
          if (run.promptId) settlePrompt(run, null)
          const id = `prompt-${++promptSeq}`
          const kind = value.kind === 'select' ? 'select' : value.kind === 'secret' ? 'secret' : 'text'
          run.promptId = id
          run.promptResolve = resolve
          run.promptReject = reject
          const prompt = {
            id,
            kind,
            message: String(value.message || ''),
            placeholder: typeof value.placeholder === 'string' ? value.placeholder : null,
            options: kind === 'select' && Array.isArray(value.options)
              ? value.options.map((option) => ({
                  id: String(option && option.id !== undefined ? option.id : ''),
                  label: String(option && option.label !== undefined ? option.label : ''),
                  description: option && typeof option.description === 'string' ? option.description : null,
                }))
              : null,
          }
          const signal = value.signal
          if (signal) {
            const onAbort = () => {
              if (active === run && run.promptId === id) settlePrompt(run, null)
            }
            if (signal.aborted) {
              onAbort()
              return
            }
            signal.addEventListener('abort', onAbort, { once: true })
            run.promptAbortCleanup = () => signal.removeEventListener('abort', onAbort)
          }
          setState({ prompt })
        })
      },
    }

    const finish = (patch) => {
      if (active !== run) return
      if (run.promptId) settlePrompt(run, null)
      active = null
      setState({ prompt: null, ...patch })
    }

    Promise.resolve()
      .then(() => authorization.begin({ key, method, signal: controller.signal, interaction }))
      .then((outcome) => {
        const statusValue = outcome && outcome.status === 'authorized' ? 'authorized' : 'cancelled'
        finish(statusValue === 'authorized' ? { status: 'authorized', error: null } : { status: 'cancelled' })
      })
      .catch((error) => {
        if (controller.signal.aborted || run.cancelRequested) finish({ status: 'cancelled' })
        else finish({ status: 'failed', error: safeOAuthError(error) })
      })

    return { ok: true, state: snapshotState() }
  }

  function answer(promptId, value) {
    if (!active || !active.promptId || active.promptId !== promptId) {
      return { ok: false, code: 'PROMPT_NOT_FOUND', state: snapshotState() }
    }
    const prompt = state.prompt
    const text = value === undefined || value === null ? '' : String(value)
    if (prompt && prompt.kind === 'select') {
      const options = Array.isArray(prompt.options) ? prompt.options : []
      if (!options.some((option) => option.id === text)) {
        return { ok: false, code: 'INVALID_OPTION', state: snapshotState() }
      }
    }
    settlePrompt(active, { ok: true, value: text })
    return { ok: true, state: snapshotState() }
  }

  function cancel() {
    const run = active
    if (!run) return { ok: true, state: snapshotState() }
    run.cancelRequested = true
    setState({ status: 'cancelling' })
    try {
      authorization.cancel(run.key)
    } catch {}
    try {
      run.controller.abort()
    } catch {}
    if (run.promptId) settlePrompt(run, null)
    return { ok: true, state: snapshotState() }
  }

  function dispose() {
    const run = active
    if (!run) return
    run.cancelRequested = true
    try {
      authorization.cancel(run.key)
    } catch {}
    try {
      run.controller.abort()
    } catch {}
    if (run.promptId) settlePrompt(run, null)
    active = null
  }

  return { start, status, answer, cancel, dispose }
}

export function apply(ctx, config) {
  const settings = config && typeof config === 'object' ? config : {}
  const minimaxEndpoint = typeof settings.endpoint === 'string' && settings.endpoint ? settings.endpoint : DEFAULT_ENDPOINT
  const minimaxRef = typeof settings.credentialRef === 'string' && settings.credentialRef
    ? settings.credentialRef
    : DEFAULT_CREDENTIAL_REF
  const qianfanEndpoint = typeof settings.qianfanEndpoint === 'string' && settings.qianfanEndpoint
    ? settings.qianfanEndpoint
    : DEFAULT_QIANFAN_ENDPOINT
  const qianfanRef = typeof settings.qianfanCredentialRef === 'string' && settings.qianfanCredentialRef
    ? settings.qianfanCredentialRef
    : DEFAULT_QIANFAN_CREDENTIAL_REF
  const qianfanApiKeyRef = typeof settings.qianfanApiKeyCredentialRef === 'string' && settings.qianfanApiKeyCredentialRef
    ? settings.qianfanApiKeyCredentialRef
    : DEFAULT_QIANFAN_API_KEY_REF
  const qianfanModelsEndpoint = typeof settings.qianfanModelsEndpoint === 'string' && settings.qianfanModelsEndpoint
    ? settings.qianfanModelsEndpoint
    : DEFAULT_QIANFAN_MODELS_ENDPOINT
  const copilotUsageEndpoint = typeof settings.copilotUsageEndpoint === 'string' && settings.copilotUsageEndpoint
    ? settings.copilotUsageEndpoint
    : ''
  const geminiRef = typeof settings.geminiCredentialRef === 'string' && settings.geminiCredentialRef
    ? settings.geminiCredentialRef
    : DEFAULT_GEMINI_CREDENTIAL_REF
  const geminiModelsEndpoint = typeof settings.geminiModelsEndpoint === 'string' && settings.geminiModelsEndpoint
    ? settings.geminiModelsEndpoint
    : DEFAULT_GEMINI_MODELS_ENDPOINT
  const geminiDefaultModel = typeof settings.geminiModel === 'string' && settings.geminiModel
    ? settings.geminiModel
    : DEFAULT_GEMINI_MODEL
  const geminiQuotaRef = typeof settings.geminiQuotaCredentialRef === 'string' && settings.geminiQuotaCredentialRef
    ? settings.geminiQuotaCredentialRef
    : DEFAULT_GEMINI_QUOTA_CREDENTIAL_REF

  const loginManager = createQianfanLoginManager(ctx, {
    credentialRef: qianfanRef,
    endpoint: qianfanEndpoint,
    browserPath: settings.browserPath,
    profileDir: settings.browserProfileDir,
  })
  ctx.effect(() => () => loginManager.dispose())

  let oauthManager = null
  ctx.inject(['authorization'], (authCtx) => {
    oauthManager = createOAuthLoginManager(ctx, authCtx.authorization, DEFAULT_OAUTH_PROVIDERS)
    authCtx.effect(() => () => {
      if (oauthManager) oauthManager.dispose()
      oauthManager = null
    })
  })

  ctx.inject(['webServer'], (webCtx) => {
    const register = (path, handler) => webCtx.effect(() => webCtx.webServer.register({ kind: 'exact', path, handler }))
    register('/plugins/minimax-quota/usage', (req, res) => handleMinimax(ctx, minimaxRef, minimaxEndpoint, req, res))
    register('/plugins/minimax-quota/qianfan-usage', (req, res) => handleQianfan(ctx, qianfanRef, qianfanEndpoint, req, res))
    register('/plugins/minimax-quota/copilot-usage', (req, res) => handleCopilotUsage(ctx, copilotUsageEndpoint, req, res))
    register('/plugins/minimax-quota/gemini-status', (req, res) => handleGeminiStatus(ctx, geminiRef, geminiModelsEndpoint, geminiDefaultModel, geminiQuotaRef, req, res))
    register('/plugins/minimax-quota/gemini-model', (req, res) => handleGeminiModel(ctx, geminiRef, geminiModelsEndpoint, req, res))
    register('/plugins/minimax-quota/gemini-visible-models', (req, res) => handleGeminiVisibleModels(ctx, req, res))
    for (const providerName of Object.keys(MODEL_VISIBILITY_PROVIDERS)) {
      register(`/plugins/minimax-quota/model-visibility/${providerName}`, (req, res) => {
        if ((req.method || 'GET') === 'POST') return handleModelVisibility(ctx, providerName, req, res)
        return handleModelVisibilityStatus(ctx, providerName, req, res)
      })
    }
    register('/plugins/minimax-quota/qianfan-cookie', (req, res) => handleQianfanCookie(ctx, qianfanRef, req, res))
    register('/plugins/minimax-quota/credentials', (req, res) => handleCredentials(
      ctx,
      { minimax: minimaxRef, qianfan: qianfanApiKeyRef, qianfanCookie: qianfanRef },
      { minimax: minimaxEndpoint, qianfanModels: qianfanModelsEndpoint },
      req,
      res,
    ))
    register('/plugins/minimax-quota/qianfan-login/start', async (req, res) => {
      if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
      const result = await loginManager.start()
      sendJson(res, 200, result)
    })
    register('/plugins/minimax-quota/qianfan-login/status', (req, res) => {
      if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res, 'GET')
      sendJson(res, 200, { ok: true, ...loginManager.status() })
    })
    register('/plugins/minimax-quota/qianfan-login/cancel', (req, res) => {
      if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
      sendJson(res, 200, { ok: true, ...loginManager.cancel() })
    })
    register('/plugins/minimax-quota/oauth/status', async (req, res) => {
      if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res, 'GET')
      if (!oauthManager) {
        sendJson(res, 503, { ok: false, code: 'OAUTH_UNAVAILABLE' })
        return
      }
      sendJson(res, 200, await oauthManager.status())
    })
    register('/plugins/minimax-quota/oauth/start', async (req, res) => {
      if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
      if (!oauthManager) {
        sendJson(res, 503, { ok: false, code: 'OAUTH_UNAVAILABLE' })
        return
      }
      let body = null
      try {
        body = await readJsonBody(req)
      } catch {
        sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
        return
      }
      const providerId = body && typeof body.provider === 'string' ? body.provider : ''
      const method = body && typeof body.method === 'string' && body.method ? body.method : 'oauth'
      let result
      try {
        result = await oauthManager.start(providerId, method)
      } catch (error) {
        sendJson(res, 500, { ok: false, code: 'INTERNAL', message: safeOAuthError(error) })
        return
      }
      if (result.ok) {
        sendJson(res, 200, result)
        return
      }
      const statusCode = result.code === 'ALREADY_IN_FLIGHT' ? 409
        : result.code === 'OAUTH_UNAVAILABLE' ? 503
          : 400
      sendJson(res, statusCode, result)
    })
    register('/plugins/minimax-quota/oauth/answer', async (req, res) => {
      if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
      if (!oauthManager) {
        sendJson(res, 503, { ok: false, code: 'OAUTH_UNAVAILABLE' })
        return
      }
      let body = null
      try {
        body = await readJsonBody(req)
      } catch {
        sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
        return
      }
      const result = oauthManager.answer(
        body && typeof body.promptId === 'string' ? body.promptId : '',
        body && body.value !== undefined && body.value !== null ? String(body.value) : '',
      )
      sendJson(res, result.ok ? 200 : 400, result)
    })
    register('/plugins/minimax-quota/oauth/cancel', async (req, res) => {
      if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
      if (!oauthManager) {
        sendJson(res, 503, { ok: false, code: 'OAUTH_UNAVAILABLE' })
        return
      }
      sendJson(res, 200, oauthManager.cancel())
    })
  })
}
