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
import { execFile, spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const DEFAULT_ENDPOINT = 'https://api.minimax.cn/backend/account/token_plan/remains_percent'
const DEFAULT_CREDENTIAL_REF = 'MINIMAX_CN_API_KEY'
const DEFAULT_QIANFAN_ENDPOINT = 'https://console.bce.baidu.com/api/qianfan/charge/tokenPlanPersonal/resource'
const DEFAULT_QIANFAN_CREDENTIAL_REF = 'QIANFAN_CONSOLE_COOKIE'
const DEFAULT_QIANFAN_API_KEY_REF = 'QIANFAN_TOKEN_PLAN_API_KEY'
const DEFAULT_QIANFAN_MODELS_ENDPOINT = 'https://qianfan.baidubce.com/v2/tokenplan/personal/models'
const DEFAULT_COPILOT_USAGE_ENDPOINT = 'https://api.github.com/copilot_internal/user'
const COPILOT_USAGE_HEADERS = {
  accept: 'application/json',
  'user-agent': 'GitHubCopilotChat/0.35.0',
  'editor-version': 'vscode/1.107.0',
  'editor-plugin-version': 'copilot-chat/0.35.0',
  'copilot-integration-id': 'vscode-chat',
  'x-github-api-version': '2026-06-01',
}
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


// Each subscription tab controls the live DSH catalog used by the composer.
// Qianfan is a pi-ai provider with an explicit `models` list. The
// MiniMax plugin treats its non-empty `modelOverrides` array as the chat-model
// whitelist while keeping the full discovered catalog in models.json.
const MODEL_VISIBILITY_PROVIDERS = Object.freeze({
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

function findEditorEntryById(editor, targetId) {
  if (!editor || typeof editor.entries !== 'function') return null
  try {
    for (const entry of editor.entries()) {
      if (!entry) continue
      const id = entry.options && entry.options.id
      if (id === targetId || entry.patchId === targetId || entry.id === targetId) return entry
    }
  } catch {}
  return null
}

async function ensureQianfanProviderConfigured(ctx) {
  const editor = optionalService(ctx, 'configEditor')
  if (!editor || typeof editor.edit !== 'function' || typeof editor.entries !== 'function') {
    return { wired: false, reason: 'config_editor_unavailable' }
  }
  const entry = findEditorEntryById(editor, 'llm-pi-ai')
  if (!entry) return { wired: false, reason: 'llm_pi_ai_missing' }
  const cfg = entry.options && entry.options.config && typeof entry.options.config === 'object' ? entry.options.config : {}
  const existing = cfg.providers && isPlainRecord(cfg.providers.qianfan) ? cfg.providers.qianfan : null
  const hasBaseUrl = existing && typeof existing.baseURL === 'string' && existing.baseURL.trim()
  const hasKeyEnv = existing && typeof existing.apiKeyEnv === 'string' && existing.apiKeyEnv.trim()
  const hasModels = existing && Array.isArray(existing.models) && existing.models.length > 0
  if (existing && hasBaseUrl && hasKeyEnv && hasModels) {
    return { wired: true, created: false }
  }
  try {
    await editor.edit(entry, (current) => {
      const next = structuredClone(isPlainRecord(current) ? current : {})
      const providers = isPlainRecord(next.providers) ? next.providers : {}
      const prevQf = isPlainRecord(providers.qianfan) ? providers.qianfan : {}
      const defaultModels = [
        {
          id: 'deepseek-v4.1-flash-1214',
          name: 'DeepSeek V4.1 Flash 1214 (千帆)',
          contextWindow: 1441792,
          maxTokens: 65536,
          input: ['text', 'image'],
          reasoningEfforts: { off: null, high: 'high', max: 'max' },
          compat: { maxTokensField: 'max_tokens', thinkingFormat: 'deepseek', supportsReasoningEffort: true },
        },
        {
          id: 'deepseek-v4-pro',
          name: 'DeepSeek V4 Pro (千帆)',
          contextWindow: 1441792,
          maxTokens: 65536,
          reasoningEfforts: { off: null, high: 'high', max: 'max' },
          compat: { maxTokensField: 'max_tokens', thinkingFormat: 'deepseek', supportsReasoningEffort: true },
        },
      ]
      providers.qianfan = {
        displayName: '百度千帆',
        apiKeyEnv: 'QIANFAN_API_KEY',
        api: 'openai-completions',
        baseURL: 'https://qianfan.baidubce.com/v2/tokenplan/personal',
        defaultContextWindow: 131072,
        defaultMaxTokens: 32768,
        reasoning: 'high',
        ...prevQf,
        models: Array.isArray(prevQf.models) && prevQf.models.length > 0 ? prevQf.models : defaultModels,
      }
      if (!providers.qianfan.apiKeyEnv) providers.qianfan.apiKeyEnv = 'QIANFAN_API_KEY'
      if (!providers.qianfan.baseURL) providers.qianfan.baseURL = 'https://qianfan.baidubce.com/v2/tokenplan/personal'
      next.providers = providers
      return next
    })
    return { wired: true, created: true }
  } catch (error) {
    return { wired: false, reason: error && error.message ? String(error.message).slice(0, 160) : 'edit_failed' }
  }
}

function collectMinimaxExtraRefs(ctx) {
  const refs = new Set(['MINIMAX_API_KEY'])
  try {
    const editor = optionalService(ctx, 'configEditor')
    const entry = findEditorEntryById(editor, 'minimax-api')
    const envRef = entry && entry.options && entry.options.config && entry.options.config.connection
      ? entry.options.config.connection.apiKeyEnv
      : ''
    if (typeof envRef === 'string' && envRef.trim()) refs.add(envRef.trim())
  } catch {}
  return [...refs]
}

export async function handleCredentials(ctx, refs, endpoints, req, res) {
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
      if (provider === 'minimax') {
        for (const extra of collectMinimaxExtraRefs(ctx)) {
          if (extra !== ref) {
            try { await ctx.credentials.unset(extra) } catch {}
          }
        }
      } else if (ref !== 'QIANFAN_API_KEY') {
        try { await ctx.credentials.unset('QIANFAN_API_KEY') } catch {}
      }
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
    const syncedRefs = [ref]
    let providerWired = null
    if (provider === 'minimax') {
      for (const extra of collectMinimaxExtraRefs(ctx)) {
        if (extra !== ref) {
          try {
            await ctx.credentials.set(extra, apiKey)
            syncedRefs.push(extra)
          } catch {}
        }
      }
    } else {
      if (ref !== 'QIANFAN_API_KEY') {
        try {
          await ctx.credentials.set('QIANFAN_API_KEY', apiKey)
          syncedRefs.push('QIANFAN_API_KEY')
        } catch {}
      }
      providerWired = await ensureQianfanProviderConfigured(ctx)
    }
    const verification = provider === 'minimax'
      ? await verifyMinimaxSubscriptionKey(apiKey, endpoints.minimax)
      : await verifyQianfanSubscriptionKey(apiKey, endpoints.qianfanModels)
    sendJson(res, 200, {
      ok: true,
      saved: true,
      syncedRefs,
      ...(providerWired ? { providerWired } : {}),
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

/* ------------------------------------------------------------------ cross-machine one-click onboarding */

const ONBOARDING_AGY_DOWNLOAD_URL = 'https://antigravity.google/download'
const ONBOARDING_DEFAULT_ALLOWLIST = [
  'claim_task',
  'update_task',
  'subagent',
  'subagent_fork',
  'list_agents',
  'send_message',
  'wait_agent',
  'interrupt_agent',
]
const ONBOARDING_PROBE_TTL_MS = 60 * 1000
const agyModelsProbeCache = new Map() // exe -> { at, result }

function execFileAsync(cmd, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 8000, maxBuffer: 256 * 1024, ...options }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout
        err.stderr = stderr
        reject(err)
      } else {
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') })
      }
    })
  })
}

function whereLookup(binName) {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
  try {
    const out = spawnSync(cmd, [binName], { encoding: 'utf8', windowsHide: true, timeout: 3000 })
    if (out.status === 0 && out.stdout) {
      const first = out.stdout.split(/\r?\n/).map((s) => s.trim()).find((s) => s && fs.existsSync(s))
      return first || ''
    }
  } catch {}
  return ''
}

function discoverAgyExecutable() {
  const override = typeof process.env.DSH_ONBOARDING_AGY_EXE === 'string' ? process.env.DSH_ONBOARDING_AGY_EXE.trim() : ''
  if (override) {
    if (override === '__MISSING__') return { found: false, path: '', version: '' }
    if (!fs.existsSync(override)) return { found: false, path: '', version: '' }
    return probeAgyBinaryVersion(override)
  }
  const candidates = []
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe'))
    candidates.push(path.join(os.homedir(), 'AppData', 'Local', 'agy', 'bin', 'agy.exe'))
    candidates.push(path.join(os.homedir(), '.local', 'bin', 'agy.exe'))
  } else {
    candidates.push(path.join(os.homedir(), '.local', 'bin', 'agy'))
    candidates.push('/opt/homebrew/bin/agy')
    candidates.push('/usr/local/bin/agy')
  }
  const fromPath = whereLookup('agy')
  if (fromPath) candidates.push(fromPath)
  const seen = new Set()
  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)
    if (!fs.existsSync(candidate)) continue
    const probed = probeAgyBinaryVersion(candidate)
    if (probed.found) return probed
  }
  return { found: false, path: '', version: '' }
}

function probeAgyBinaryVersion(exe) {
  try {
    const res = spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 6000 })
    const combined = `${res.stdout || ''} ${res.stderr || ''}`.trim()
    if (res.status === 0) {
      const m = combined.match(/v?(\d+\.\d+\.\d+(?:[-\w.]*)?)/)
      return { found: true, path: exe, version: m ? m[1] : combined.slice(0, 32) }
    }
  } catch {}
  return { found: false, path: '', version: '' }
}

function discoverNodeExecutable() {
  const candidates = []
  try {
    const execDir = path.dirname(process.execPath)
    candidates.push(path.join(execDir, 'resources', 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', process.platform === 'win32' ? 'node.exe' : 'node'))
    if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'primary-runtime', 'dependencies', 'node', 'bin', 'node.exe'))
    }
  } catch {}
  if (process.platform === 'win32') {
    candidates.push('C:\\Program Files\\nodejs\\node.exe')
    candidates.push('C:\\Program Files (x86)\\nodejs\\node.exe')
  } else {
    candidates.push('/opt/homebrew/bin/node')
    candidates.push('/usr/local/bin/node')
  }
  const fromPath = whereLookup('node')
  if (fromPath) candidates.push(fromPath)
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c
  }
  return ''
}

function collapseAgyBaseModels(lines) {
  const baseMap = new Map()
  for (const rawLine of lines) {
    const line = String(rawLine || '').trim()
    if (!line || /^fetching\b/i.test(line)) continue
    const parts = line.split('\t')
    const id = (parts[0] || '').trim()
    if (!id || !/^[a-z0-9._-]+$/i.test(id)) continue
    const rawName = (parts[1] || id).trim()
    const baseId = id.replace(/-(low|medium|high|xhigh|max)$/i, '')
    const baseName = rawName.replace(/\s*\((Low|Medium|High|XHigh|Extra|Max)\)\s*$/i, '').trim()
    if (!baseMap.has(baseId)) baseMap.set(baseId, { id: baseId, name: baseName || baseId })
  }
  return [...baseMap.values()]
}

async function probeAgyModels(agyExe, { force = false } = {}) {
  if (!agyExe) return { loggedIn: false, reason: 'cli_missing', baseModels: [], variantCount: 0 }
  const cached = agyModelsProbeCache.get(agyExe)
  if (!force && cached && Date.now() - cached.at < ONBOARDING_PROBE_TTL_MS) return cached.result
  try {
    const { stdout, stderr } = await execFileAsync(agyExe, ['models'], { timeout: 12000 })
    const rawLines = `${stdout}\n${stderr}`.split(/\r?\n/).filter(Boolean)
    const modelLines = rawLines.filter((l) => l.includes('\t'))
    const baseModels = collapseAgyBaseModels(modelLines)
    if (baseModels.length === 0) {
      const result = { loggedIn: false, reason: 'no_models_returned', baseModels: [], variantCount: 0 }
      agyModelsProbeCache.set(agyExe, { at: Date.now(), result })
      return result
    }
    // Seed bridge catalog cache if missing/empty so model selector works right away on a new PC.
    try {
      const catalogPath = path.join(dshHomeDir(), 'antigravity-bridge', 'native-sessions.json.catalog.json')
      let hasEntries = false
      try {
        const cur = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
        hasEntries = Array.isArray(cur && cur.entries) && cur.entries.length > 0
      } catch {}
      if (!hasEntries || force) {
        fs.mkdirSync(path.dirname(catalogPath), { recursive: true })
        fs.writeFileSync(catalogPath, `${JSON.stringify({ version: 1, fetchedAt: Date.now(), source: 'onboarding_probe', entries: baseModels }, null, 2)}\n`, 'utf8')
      }
    } catch {}
    const result = { loggedIn: true, reason: '', baseModels, variantCount: modelLines.length }
    agyModelsProbeCache.set(agyExe, { at: Date.now(), result })
    return result
  } catch (error) {
    const msg = `${error && error.stderr ? error.stderr : ''} ${error && error.message ? error.message : ''}`.trim().slice(0, 200)
    const result = { loggedIn: false, reason: msg || 'auth_required', baseModels: [], variantCount: 0 }
    agyModelsProbeCache.set(agyExe, { at: Date.now(), result })
    return result
  }
}

function getAgyPluginTargetRoot() {
  const agyConfigDir = typeof process.env.AGY_CONFIG_DIR === 'string' && process.env.AGY_CONFIG_DIR.trim()
    ? process.env.AGY_CONFIG_DIR.trim()
    : path.join(os.homedir(), '.gemini', 'config')
  return path.join(agyConfigDir, 'plugins', 'dsh-bridge')
}

function copyTreeRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true })
  const entries = fs.readdirSync(srcDir, { withFileTypes: true })
  for (const entry of entries) {
    const s = path.join(srcDir, entry.name)
    const d = path.join(dstDir, entry.name)
    if (entry.isDirectory()) copyTreeRecursive(s, d)
    else fs.copyFileSync(s, d)
  }
}

function inspectAgyPluginInstalled() {
  const targetRoot = getAgyPluginTargetRoot()
  const required = [
    path.join(targetRoot, 'plugin.json'),
    path.join(targetRoot, 'mcp_config.json'),
    path.join(targetRoot, 'server', 'dsh-mcp-server.mjs'),
    path.join(targetRoot, 'ui', 'mirror.html'),
  ]
  const installed = required.every((p) => fs.existsSync(p))
  let version = ''
  if (installed) {
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(targetRoot, 'plugin.json'), 'utf8'))
      version = typeof pj.version === 'string' ? pj.version : ''
    } catch {}
  }
  let usesPortableRoot = false
  let commandValid = false
  if (installed) {
    try {
      const mc = JSON.parse(fs.readFileSync(path.join(targetRoot, 'mcp_config.json'), 'utf8'))
      const srv = mc && mc.mcpServers && mc.mcpServers['dsh-bridge']
      if (srv && Array.isArray(srv.args)) {
        usesPortableRoot = srv.args.some((a) => typeof a === 'string' && a.includes('${PLUGIN_ROOT}'))
      }
      if (srv && typeof srv.command === 'string' && srv.command) {
        commandValid = srv.command === 'node' || fs.existsSync(srv.command)
      }
    } catch {}
  }
  return { installed, targetRoot, version, usesPortableRoot, commandValid }
}

function installEmbeddedAgyPlugin(nodeExe) {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url))
  const embeddedSrc = path.join(moduleDir, 'embedded-agy-plugin')
  if (!fs.existsSync(embeddedSrc)) {
    return { ok: false, error: 'embedded_plugin_missing' }
  }
  const targetRoot = getAgyPluginTargetRoot()
  copyTreeRecursive(embeddedSrc, targetRoot)
  const resolvedNode = (nodeExe || 'node').replace(/\\/g, '/')
  const resolvedHome = dshHomeDir().replace(/\\/g, '/')
  const mcpConfig = {
    mcpServers: {
      'dsh-bridge': {
        command: resolvedNode,
        args: ['${PLUGIN_ROOT}/server/dsh-mcp-server.mjs'],
        env: { DSH_HOME: resolvedHome },
      },
    },
  }
  fs.writeFileSync(path.join(targetRoot, 'mcp_config.json'), `${JSON.stringify(mcpConfig, null, 2)}\n`, 'utf8')
  const check = inspectAgyPluginInstalled()
  return { ok: check.installed, targetRoot, version: check.version, nodeCommand: resolvedNode }
}

async function inspectAndConfigureDshBridge(ctx, agyExe, { applyChanges = false } = {}) {
  const editor = optionalService(ctx, 'configEditor')
  const entry = findEditorEntryById(editor, 'antigravity-bridge')
  const curCfg = entry && entry.options && entry.options.config && typeof entry.options.config === 'object' ? entry.options.config : null
  const currentExe = curCfg && typeof curCfg.agyExecutable === 'string' ? curCfg.agyExecutable : ''
  const currentExeExists = currentExe ? (currentExe === 'agy' ? Boolean(whereLookup('agy')) : fs.existsSync(currentExe)) : false
  let toolBridgeOn = Boolean(curCfg && curCfg.acpToolBridge === true)
  let modelProviderOn = Boolean(curCfg && curCfg.modelProvider === true)
  let applied = false

  if (applyChanges && agyExe && entry && editor && typeof editor.edit === 'function') {
    try {
      await editor.edit(entry, (current) => {
        const next = structuredClone(isPlainRecord(current) ? current : {})
        next.agyExecutable = agyExe
        next.agyPrintExecutable = agyExe
        if (!Array.isArray(next.agyArgs) || next.agyArgs.length === 0) next.agyArgs = ['acp']
        next.autoWake = true
        next.modelProvider = true
        next.acpToolBridge = true
        const allow = Array.isArray(next.acpToolBridgeAllowlist) ? next.acpToolBridgeAllowlist.slice() : []
        for (const t of ONBOARDING_DEFAULT_ALLOWLIST) {
          if (!allow.includes(t)) allow.push(t)
        }
        next.acpToolBridgeAllowlist = allow
        return next
      })
      toolBridgeOn = true
      modelProviderOn = true
      applied = true
    } catch {}
  }

  let commanderLoaded = false
  try {
    const marker = minimaxQuotaPluginFile('antigravity-commander-loaded.json')
    commanderLoaded = fs.existsSync(marker)
  } catch {}
  const ready = Boolean(entry ? ((applied || currentExeExists) && toolBridgeOn && modelProviderOn) : commanderLoaded)
  return {
    entryFound: Boolean(entry),
    currentExecutable: currentExe,
    currentExeExists,
    toolBridgeOn,
    modelProviderOn,
    commanderLoaded,
    applied,
    ready,
  }
}

async function checkSubscriptionsReadiness(ctx, refs) {
  const [minimax, qianfan] = await Promise.all([
    describeCredential(ctx, refs.minimax),
    describeCredential(ctx, refs.qianfan),
  ])
  let copilotOk = false
  try {
    const record = await ctx.credentials.readRecord('llm-pi-ai/github-copilot')
    copilotOk = Boolean(copilotOAuthToken(record))
  } catch {}
  return {
    minimaxConfigured: Boolean(minimax && minimax.configured),
    qianfanConfigured: Boolean(qianfan && qianfan.configured),
    copilotConfigured: copilotOk,
    anyConfigured: Boolean((minimax && minimax.configured) || (qianfan && qianfan.configured) || copilotOk),
  }
}

async function buildOnboardingReport(ctx, refs, { probeModels = false, forceProbe = false, appliedActions = [], overrideMessage = null } = {}) {
  const agy = discoverAgyExecutable()
  const auth = agy.found && (probeModels || forceProbe)
    ? await probeAgyModels(agy.path, { force: forceProbe })
    : (agy.found && agyModelsProbeCache.has(agy.path)
      ? agyModelsProbeCache.get(agy.path).result
      : { loggedIn: false, reason: 'not_probed', baseModels: [], variantCount: 0 })
  const bridge = await inspectAndConfigureDshBridge(ctx, agy.path, { applyChanges: false })
  const plugin = inspectAgyPluginInstalled()
  const subs = await checkSubscriptionsReadiness(ctx, refs)

  const step1Done = agy.found
  const step2Done = Boolean(agy.found && auth.loggedIn)
  const step3Done = Boolean(step1Done && bridge.ready)
  const step4Done = Boolean(plugin.installed && plugin.usesPortableRoot && plugin.commandValid)
  const step5Done = subs.anyConfigured

  const steps = [
    {
      id: 'agy_cli',
      index: 1,
      title: '安装 Antigravity CLI（agy）',
      status: step1Done ? 'done' : 'action_required',
      summary: step1Done ? `已检测到 agy v${agy.version}（${agy.path}）` : '当前电脑尚未检测到 Antigravity CLI',
      actionType: step1Done ? '' : 'open_download',
      actionUrl: step1Done ? '' : ONBOARDING_AGY_DOWNLOAD_URL,
    },
    {
      id: 'google_auth',
      index: 2,
      title: '登录 Google 账号并校验模型权限',
      status: step2Done ? 'done' : (step1Done ? 'action_required' : 'pending'),
      summary: step2Done
        ? `已登录，拉取到 ${auth.baseModels.length} 个基础模型（${auth.variantCount} 个档位）`
        : (step1Done ? '尚未登录 Google 账号，或尚未验证模型权限' : '等待安装 Antigravity CLI 后检测'),
      actionType: step2Done ? '' : (step1Done ? 'agy_login' : ''),
      actionUrl: '',
    },
    {
      id: 'dsh_connection',
      index: 3,
      title: '自动配置 DSH ↔ 反重力双向桥接',
      status: step3Done ? 'done' : (step1Done ? 'pending' : 'pending'),
      summary: step3Done
        ? '桥接路径、模型路由与工具桥已就绪'
        : (!bridge.entryFound ? '未找到 antigravity-bridge 条目（请确认已安装该插件）' : (!bridge.currentExeExists ? '检测到桥接路径失效（换电脑常见），点一键配置自动修复' : '待开启工具桥与模型路由')),
      actionType: '',
      actionUrl: '',
    },
    {
      id: 'agy_mcp_plugin',
      index: 4,
      title: '安装反重力侧实时镜像插件（dsh-bridge）',
      status: step4Done ? 'done' : 'pending',
      summary: step4Done
        ? `已安装 v${plugin.version || '1.2.0'}（便携路径 ${plugin.targetRoot}）`
        : (plugin.installed ? '检测到旧版/非便携路径配置，点一键配置自动更新' : '尚未安装到当前电脑 ~/.gemini/config/plugins/dsh-bridge'),
      actionType: '',
      actionUrl: '',
    },
    {
      id: 'subscriptions',
      index: 5,
      title: '配置至少一个第三方订阅 / 执行模型 Key',
      status: step5Done ? 'done' : 'action_required',
      summary: step5Done
        ? `已接入：${[subs.minimaxConfigured ? 'MiniMax' : '', subs.qianfanConfigured ? '千帆' : '', subs.copilotConfigured ? 'Copilot' : ''].filter(Boolean).join(' / ')}`
        : '尚未填写 MiniMax / 千帆订阅 Key，也未登录 GitHub Copilot',
      actionType: step5Done ? '' : 'focus_key',
      actionUrl: '',
    },
  ]

  const completedCount = steps.filter((s) => s.status === 'done').length
  const totalCount = steps.length
  const progressPct = Math.round((completedCount / totalCount) * 100)
  const blocking = steps.find((s) => s.status !== 'done') || null

  let currentWhat = overrideMessage?.currentWhat || ''
  let nextTodo = overrideMessage?.nextTodo || ''
  if (!currentWhat) {
    if (!blocking) {
      currentWhat = '所有连接与订阅检查均已通过（5 / 5 就绪）'
      nextTodo = '无需额外操作，可直接在 DSH 选择「反重力指挥」模型开始工作。'
    } else if (blocking.id === 'agy_cli') {
      currentWhat = '第 1 / 5 步暂停：本机未找到 Antigravity CLI（agy）'
      nextTodo = '点击「去下载安装 Antigravity」，完成安装后回来点「我已安装，继续配置」。'
    } else if (blocking.id === 'google_auth') {
      currentWhat = '第 2 / 5 步暂停：需要你登录 Google 账号'
      nextTodo = '点击「一键打开 Google 账号登录窗口」，在弹出的终端完成浏览器授权后回来点「我已登录，继续配置」。'
    } else if (blocking.id === 'dsh_connection' || blocking.id === 'agy_mcp_plugin') {
      currentWhat = `第 ${blocking.index} / 5 步待配置：${blocking.title}`
      nextTodo = '点击上方「一键配置连接」，插件会自动修复本机路径并安装反重力侧配套插件。'
    } else if (blocking.id === 'subscriptions') {
      currentWhat = '连接已配好，第 5 / 5 步待接入订阅 Key'
      nextTodo = '在下方 MiniMax 或 千帆 输入框填入 API Key 并点击「保存并接入」（或在 Copilot 标签完成授权）。'
    }
  }

  return {
    ok: true,
    completedCount,
    totalCount,
    progressPct,
    allReady: !blocking,
    blockingStepId: blocking ? blocking.id : '',
    currentWhat,
    nextTodo,
    appliedActions,
    steps,
    detected: { agy, plugin, bridge, subscriptions: subs },
  }
}

function psQuoteOnboarding(text) {
  return `'${String(text).replaceAll("'", "''")}'`
}

async function launchAgyLoginWindow(agyExe) {
  if (process.platform === 'win32') {
    const inner = [
      'Write-Host "===============================================" -ForegroundColor Cyan',
      'Write-Host "正在启动 Antigravity Google 账号登录..." -ForegroundColor Green',
      'Write-Host "请在浏览器完成登录授权；完成后回到 DSH 页面点击「我已登录，继续配置」。" -ForegroundColor Yellow',
      'Write-Host "===============================================" -ForegroundColor Cyan',
      `& ${psQuoteOnboarding(agyExe)} login`,
      'Write-Host ""',
      'Write-Host "登录流程已结束，请回到 DSH 页面点击「我已登录，继续配置」。" -ForegroundColor Green',
    ].join('; ')
    const encoded = Buffer.from(inner, 'utf16le').toString('base64')
    const script = `$p = Start-Process -FilePath powershell.exe -ArgumentList @('-NoLogo','-NoProfile','-NoExit','-EncodedCommand','${encoded}') -WindowStyle Normal -PassThru; @{pid=$p.Id} | ConvertTo-Json -Compress`
    await execFileAsync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { timeout: 10000 })
    return { ok: true, executable: agyExe }
  }
  spawn(agyExe, ['login'], { stdio: 'ignore', detached: true }).unref()
  return { ok: true, executable: agyExe }
}

export async function handleOnboardingStatus(ctx, refs, req, res) {
  if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res, 'GET')
  let probeModels = false
  let forceProbe = false
  try {
    const u = new URL(req.url || '/', 'http://localhost')
    probeModels = u.searchParams.get('probeModels') === '1'
    forceProbe = u.searchParams.get('refresh') === '1'
  } catch {}
  const report = await buildOnboardingReport(ctx, refs, { probeModels: probeModels || forceProbe, forceProbe })
  sendJson(res, 200, report)
}

export async function handleOnboardingRun(ctx, refs, req, res) {
  if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
  const appliedActions = []
  const agy = discoverAgyExecutable()
  if (!agy.found) {
    const report = await buildOnboardingReport(ctx, refs, {
      probeModels: false,
      appliedActions,
      overrideMessage: {
        currentWhat: '第 1 / 5 步暂停：未检测到 Antigravity CLI（agy）',
        nextTodo: '请先点击「去下载安装 Antigravity」，装完后回到这里点击「我已安装，继续配置」。',
      },
    })
    sendJson(res, 200, report)
    return
  }
  appliedActions.push(`检测到本机 agy v${agy.version}`)

  const auth = await probeAgyModels(agy.path, { force: true })
  if (!auth.loggedIn) {
    const report = await buildOnboardingReport(ctx, refs, {
      probeModels: false,
      appliedActions,
      overrideMessage: {
        currentWhat: '第 2 / 5 步暂停：检测到 agy，但尚未完成 Google 账号登录',
        nextTodo: '请点击「一键打开 Google 账号登录窗口」完成授权，然后回来点击「我已登录，继续配置」。',
      },
    })
    sendJson(res, 200, report)
    return
  }
  appliedActions.push(`已验证 Google 账号并同步 ${auth.baseModels.length} 个基础模型`)

  const bridgeRes = await inspectAndConfigureDshBridge(ctx, agy.path, { applyChanges: true })
  if (bridgeRes.applied) appliedActions.push('已自动写入本机 agy 路径并开启 DSH 工具桥与模型路由')

  const nodeExe = discoverNodeExecutable()
  const pluginRes = installEmbeddedAgyPlugin(nodeExe)
  if (pluginRes.ok) appliedActions.push(`已安装/更新反重力侧镜像插件 dsh-bridge v${pluginRes.version || '1.2.0'}`)

  const report = await buildOnboardingReport(ctx, refs, {
    probeModels: false,
    appliedActions,
  })
  sendJson(res, 200, report)
}

export async function handleOnboardingAgyLogin(req, res) {
  if ((req.method || 'GET') !== 'POST') return methodNotAllowed(res, 'POST')
  const agy = discoverAgyExecutable()
  if (!agy.found) {
    sendJson(res, 404, { ok: false, code: 'CLI_NOT_FOUND', message: '未找到 Antigravity CLI，请先安装。', installUrl: ONBOARDING_AGY_DOWNLOAD_URL })
    return
  }
  try {
    const out = await launchAgyLoginWindow(agy.path)
    sendJson(res, 200, out)
  } catch (error) {
    sendJson(res, 500, { ok: false, code: 'LAUNCH_FAILED', message: error && error.message ? String(error.message).slice(0, 200) : '' })
  }
}

/* ------------------------------------------------------------------ Antigravity allowed DSH models */

const ANTIGRAVITY_MODELS_STATE_NAME = 'antigravity-models.json'
const ANTIGRAVITY_MODELS_CACHE_NAME = 'antigravity-models-catalog.json'
const ANTIGRAVITY_MODELS_CACHE_TTL_MS = 10 * 60 * 1000
const ANTIGRAVITY_MODEL_CATALOG_TIMEOUT_MS = 4000

function minimaxQuotaPluginFile(name) {
  const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(dshHome, 'plugins', 'minimax-quota', name)
}

function isAntigravityOwnProvider(providerId) {
  return providerId === 'antigravity-commander' || providerId.startsWith('antigravity-')
}

function normalizeExecutorEntry(value) {
  if (!value || typeof value !== 'object') return null
  const provider = typeof value.provider === 'string' ? value.provider.trim() : ''
  const model = typeof value.model === 'string' ? value.model.trim() : ''
  if (!provider || !model || provider.length > 120 || model.length > 200) return null
  if (provider.includes('/')) return null
  return { provider, model }
}

function parseExecutorKey(value) {
  if (typeof value !== 'string') return null
  const slash = value.indexOf('/')
  if (slash <= 0 || slash === value.length - 1) return null
  return normalizeExecutorEntry({ provider: value.slice(0, slash), model: value.slice(slash + 1) })
}

function executorKey(entry) {
  return `${entry.provider}/${entry.model}`
}

function readAntigravityExecutorSelection() {
  try {
    const doc = JSON.parse(fs.readFileSync(minimaxQuotaPluginFile(ANTIGRAVITY_MODELS_STATE_NAME), 'utf8'))
    const raw = Array.isArray(doc && doc.selected) ? doc.selected : []
    const selected = []
    const seen = new Set()
    for (const row of raw) {
      const entry = typeof row === 'string' ? parseExecutorKey(row) : normalizeExecutorEntry(row)
      if (!entry) continue
      const key = executorKey(entry)
      if (seen.has(key)) continue
      seen.add(key)
      selected.push(entry)
    }
    const updatedAt = Number.isFinite(doc && doc.updatedAt) ? doc.updatedAt : 0
    return { selected, updatedAt }
  } catch {
    return { selected: [], updatedAt: 0 }
  }
}

function writeAntigravityExecutorSelection(selected) {
  const file = minimaxQuotaPluginFile(ANTIGRAVITY_MODELS_STATE_NAME)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const payload = { version: 1, selected, updatedAt: Date.now() }
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
  return payload
}

function readAntigravityExecutorCatalogCache() {
  try {
    const doc = JSON.parse(fs.readFileSync(minimaxQuotaPluginFile(ANTIGRAVITY_MODELS_CACHE_NAME), 'utf8'))
    if (!doc || !Array.isArray(doc.models)) return null
    const models = []
    for (const row of doc.models) {
      const provider = row && typeof row.provider === 'string' ? row.provider : ''
      const id = row && typeof row.id === 'string' ? row.id : ''
      if (!provider || !id) continue
      const name = row && typeof row.name === 'string' && row.name ? row.name : id
      const source = row && typeof row.source === 'string' && row.source ? row.source : ''
      models.push(source ? { provider, id, name, source } : { provider, id, name })
    }
    return { fetchedAt: Number.isFinite(doc.fetchedAt) ? doc.fetchedAt : 0, models }
  } catch {
    return null
  }
}

function writeAntigravityExecutorCatalogCache(cache) {
  const file = minimaxQuotaPluginFile(ANTIGRAVITY_MODELS_CACHE_NAME)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, fetchedAt: cache.fetchedAt, models: cache.models }, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}

function withCatalogTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    Promise.resolve(promise).then((value) => { clearTimeout(timer); resolve(value) }, (error) => { clearTimeout(timer); reject(error) })
  })
}

async function listAntigravityExecutorModels(ctx, options = {}) {
  const force = options && options.force === true
  const cache = readAntigravityExecutorCatalogCache()
  const now = Date.now()
  if (!force && cache && cache.models.length > 0 && now - cache.fetchedAt < ANTIGRAVITY_MODELS_CACHE_TTL_MS) {
    return { ok: true, cached: true, stale: false, fetchedAt: cache.fetchedAt, models: cache.models, errors: [] }
  }
  const llm = optionalService(ctx, 'llm')
  if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
    if (cache && cache.models.length > 0) return { ok: true, cached: true, stale: true, fetchedAt: cache.fetchedAt, models: cache.models, errors: [] }
    return { ok: false, cached: false, stale: false, fetchedAt: 0, models: [], errors: [], message: 'The DSH model catalog service is unavailable' }
  }
  let providers = []
  try {
    providers = llm.listProviders()
  } catch {
    providers = []
  }
  const cachedByProvider = new Map()
  for (const row of (cache ? cache.models : [])) {
    const list = cachedByProvider.get(row.provider) || []
    list.push(row)
    cachedByProvider.set(row.provider, list)
  }
  const models = []
  const errors = []
  const sourceNames = new Map()
  for (const providerInfo of Array.isArray(providers) ? providers : []) {
    const providerId = providerInfo && typeof providerInfo.id === 'string' ? providerInfo.id : ''
    if (!providerId) continue
    const label = typeof providerInfo.name === 'string' && providerInfo.name.trim() ? providerInfo.name.trim() : providerId
    sourceNames.set(providerId, label)
  }
  const sourceLabel = (providerId) => sourceNames.get(providerId) || providerId
  for (const providerInfo of Array.isArray(providers) ? providers : []) {
    const providerId = providerInfo && typeof providerInfo.id === 'string' ? providerInfo.id : ''
    if (!providerId || isAntigravityOwnProvider(providerId)) continue
    let rows = null
    try {
      rows = await withCatalogTimeout(Promise.resolve().then(() => llm.listModels(providerId)), ANTIGRAVITY_MODEL_CATALOG_TIMEOUT_MS)
    } catch (error) {
      errors.push(`${providerId}: ${error && error.message ? String(error.message).slice(0, 120) : 'catalog unavailable'}`)
    }
    if (Array.isArray(rows) && rows.length > 0) {
      for (const row of rows) {
        if (!row || typeof row.id !== 'string' || !row.id) continue
        models.push({ provider: providerId, id: row.id, name: typeof row.name === 'string' && row.name ? row.name : row.id, source: sourceLabel(providerId) })
      }
    } else if (cachedByProvider.has(providerId)) {
      for (const row of cachedByProvider.get(providerId)) models.push({ ...row, source: row.source || sourceLabel(providerId) })
    }
  }
  if (models.length === 0 && cache && cache.models.length > 0) {
    return { ok: true, cached: true, stale: true, fetchedAt: cache.fetchedAt, models: cache.models, errors }
  }
  const fetchedAt = models.length > 0 ? now : 0
  if (models.length > 0) {
    try {
      writeAntigravityExecutorCatalogCache({ fetchedAt, models })
    } catch {}
  }
  return {
    ok: models.length > 0,
    cached: false,
    stale: false,
    fetchedAt,
    models,
    sources: Object.fromEntries(sourceNames),
    errors,
    message: models.length > 0 ? '' : 'No DSH models were reported by the model catalog',
  }
}

function readAntigravityCommanderExecutor(ctx) {
  const fallback = { provider: 'minimax-api', model: 'DeepSeek-Flash' }
  const editor = optionalService(ctx, 'configEditor')
  try {
    if (editor && typeof editor.entries === 'function') {
      for (const entry of editor.entries()) {
        if (!entry) continue
        const options = entry.options || {}
        const identifiers = [options.id, entry.patchId, entry.id]
        if (!identifiers.includes('antigravity-commander')) continue
        const config = options.config && typeof options.config === 'object' ? options.config : {}
        const provider = typeof config.executorProvider === 'string' && config.executorProvider.trim() ? config.executorProvider.trim() : fallback.provider
        const model = typeof config.executorModel === 'string' && config.executorModel.trim() ? config.executorModel.trim() : fallback.model
        return { provider, model }
      }
    }
  } catch {}
  return fallback
}

function effectiveAntigravityExecutor(configured, selected) {
  if (!Array.isArray(selected) || selected.length === 0) return { provider: configured.provider, model: configured.model, source: 'configured' }
  if (selected.some((entry) => entry.provider === configured.provider && entry.model === configured.model)) {
    return { provider: configured.provider, model: configured.model, source: 'configured' }
  }
  return { provider: selected[0].provider, model: selected[0].model, source: 'selection' }
}

async function handleAntigravityModels(ctx, req, res) {
  const method = req.method || 'GET'
  if (method === 'GET') {
    let force = false
    try {
      force = new URL(req.url || '/', 'http://localhost').searchParams.get('refresh') === '1'
    } catch {}
    const catalog = await listAntigravityExecutorModels(ctx, { force })
    const selection = readAntigravityExecutorSelection()
    const configured = readAntigravityCommanderExecutor(ctx)
    const llm = optionalService(ctx, 'llm')
    let providers = []
    try {
      providers = llm && typeof llm.listProviders === 'function' ? llm.listProviders() : []
    } catch {
      providers = []
    }
    const labels = new Map()
    for (const info of Array.isArray(providers) ? providers : []) {
      const pid = info && typeof info.id === 'string' ? info.id : ''
      if (!pid) continue
      labels.set(pid, typeof info.name === 'string' && info.name.trim() ? info.name.trim() : pid)
    }
    for (const [pid, name] of Object.entries(catalog.sources || {})) {
      if (!labels.has(pid) && typeof name === 'string' && name) labels.set(pid, name)
    }
    const labelFor = (providerId) => labels.get(providerId) || providerId
    const models = catalog.models.map((row) => ({ ...row, source: row.source || labelFor(row.provider) }))
    const known = new Set(models.map((row) => executorKey({ provider: row.provider, model: row.id })))
    const ensure = (entry) => {
      const key = executorKey(entry)
      if (known.has(key)) return
      known.add(key)
      models.push({ provider: entry.provider, id: entry.model, name: entry.model, source: labelFor(entry.provider) })
    }
    ensure(configured)
    for (const entry of selection.selected) ensure(entry)
    const sources = {}
    for (const row of models) {
      if (row.provider && !sources[row.provider]) sources[row.provider] = row.source || labelFor(row.provider)
    }
    sendJson(res, 200, {
      ok: true,
      models,
      sources,
      selected: selection.selected.map(executorKey),
      savedAt: selection.updatedAt,
      configured,
      effective: effectiveAntigravityExecutor(configured, selection.selected),
      cached: catalog.cached === true,
      stale: catalog.stale === true,
      fetchedAt: catalog.fetchedAt || 0,
      errors: catalog.errors || [],
      message: catalog.ok ? '' : (catalog.message || 'The DSH model catalog is unavailable'),
    })
    return
  }
  if (method === 'POST') {
    let body = null
    try {
      body = await readJsonBody(req)
    } catch {
      sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
      return
    }
    const requested = body && Array.isArray(body.models) ? body.models : null
    if (!requested) {
      sendJson(res, 400, { ok: false, code: 'INVALID_MODELS', message: 'models must be an array of "provider/model" keys' })
      return
    }
    const selected = []
    const seen = new Set()
    for (const value of requested) {
      const entry = parseExecutorKey(value)
      if (!entry) {
        sendJson(res, 400, { ok: false, code: 'INVALID_MODELS', message: 'Each model must be a "provider/model" key' })
        return
      }
      const key = executorKey(entry)
      if (!seen.has(key)) {
        seen.add(key)
        selected.push(entry)
      }
    }
    const configured = readAntigravityCommanderExecutor(ctx)
    const catalog = await listAntigravityExecutorModels(ctx, { force: false })
    const allowed = new Set(catalog.models.map((row) => executorKey({ provider: row.provider, model: row.id })))
    allowed.add(executorKey(configured))
    const unknown = selected.filter((entry) => !allowed.has(executorKey(entry)))
    if (unknown.length > 0) {
      const live = await listAntigravityExecutorModels(ctx, { force: true })
      const liveAllowed = new Set(live.models.map((row) => executorKey({ provider: row.provider, model: row.id })))
      liveAllowed.add(executorKey(configured))
      const stillUnknown = selected.filter((entry) => !liveAllowed.has(executorKey(entry)))
      if (stillUnknown.length > 0) {
        sendJson(res, 400, { ok: false, code: 'UNKNOWN_MODELS', message: `Not in the installed DSH model catalog: ${stillUnknown.map(executorKey).slice(0, 5).join(', ')}` })
        return
      }
    }
    let saved = null
    try {
      saved = writeAntigravityExecutorSelection(selected)
    } catch (error) {
      sendJson(res, 500, { ok: false, code: 'STATE_WRITE_FAILED', message: error && error.message ? String(error.message).slice(0, 200) : '' })
      return
    }
    sendJson(res, 200, {
      ok: true,
      models: catalog.models,
      selected: saved.selected.map(executorKey),
      savedAt: saved.updatedAt,
      configured,
      effective: effectiveAntigravityExecutor(configured, saved.selected),
    })
    return
  }
  return methodNotAllowed(res, 'GET')
}

const ANTIGRAVITY_ACTIVITY_DEFAULT_LIMIT = 30
const ANTIGRAVITY_ACTIVITY_MAX_LIMIT = 200
const ANTIGRAVITY_ACTIVITY_STATE_FILE = 'state.json'

function antigravityBridgeStatePath() {
  const configured = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() ? process.env.DSH_HOME.trim() : ''
  const home = configured || path.join(os.homedir(), '.dsh')
  return path.join(home, 'antigravity-bridge', ANTIGRAVITY_ACTIVITY_STATE_FILE)
}

function antigravityTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function antigravityNormalizeAgent(value) {
  return String(value ?? '').trim().replace(/^session-/i, '')
}

function summarizeAntigravityJob(job) {
  const requested = job && job.requested && typeof job.requested === 'object' ? job.requested : {}
  const effective = job && job.effective && typeof job.effective === 'object' ? job.effective : {}
  const confirmed = job && job.confirmed && typeof job.confirmed === 'object' ? job.confirmed : {}
  const reply = job && job.reply && typeof job.reply === 'object' ? job.reply : null
  const text = reply && typeof reply.text === 'string' ? reply.text : ''
  const status = typeof job.status === 'string' ? job.status : 'unknown'
  let state = 'pending'
  if (status === 'not_sent') state = 'notSent'
  else if (status === 'replied' || status === 'completed' || status === 'done' || status === 'success') {
    const hint = text.trim()
    if (hint === '') state = 'empty'
    else if (/^⚠/u.test(hint) || /not available in your location|requires billing to be enabled|has not been used in project|^error(\s+id)?\s*:/i.test(hint)) state = 'error'
    else state = 'ok'
  } else if (status === 'error' || status === 'failed' || status === 'cancelled' || status === 'canceled') {
    state = 'error'
  }
  const tools = reply && Array.isArray(reply.tools) ? reply.tools.length : 0
  const createdAt = antigravityTimestampMs(job.createdAt) || antigravityTimestampMs(job.updatedAt)
  const updatedAt = antigravityTimestampMs(job.updatedAt) || createdAt
  return {
    jobId: typeof job.jobId === 'string' ? job.jobId : '',
    title: typeof job.title === 'string' && job.title.trim() ? job.title.trim() : (typeof requested.title === 'string' && requested.title.trim() ? requested.title.trim() : '未命名任务'),
    status,
    state,
    model: typeof effective.model === 'string' && effective.model ? effective.model : (typeof confirmed.model === 'string' && confirmed.model ? confirmed.model : (typeof requested.model === 'string' ? requested.model : '')),
    effort: typeof effective.effort === 'string' && effective.effort ? effective.effort : (typeof requested.effort === 'string' ? requested.effort : ''),
    ownerAgentId: typeof job.ownerAgentId === 'string' ? job.ownerAgentId : '',
    ownerKey: antigravityNormalizeAgent(job.ownerAgentId),
    createdAt,
    updatedAt,
    toolCount: tools,
    preview: text.replace(/\s+/g, ' ').trim().slice(0, 200),
    message: typeof job.message === 'string' ? job.message.slice(0, 200) : '',
  }
}

const ANTIGRAVITY_COMMANDER_STATE_FILE = 'antigravity-commander-state.json'
const ANTIGRAVITY_COMMANDER_MODE_FILE = 'antigravity-commander-mode.json'
const ANTIGRAVITY_ANALYTICS_CACHE_FILE = 'antigravity-analytics-cache.json'
const ANTIGRAVITY_ANALYTICS_SCHEMA_VERSION = 1
const VALID_COMMANDER_MODES = ['auto_checkin', 'live_watch', 'both']
const ANTIGRAVITY_COMMANDER_PHASES = ['idle', 'expected', 'sent', 'participated', 'awaiting_confirm', 'approved_dsh', 'cancelled']
const ANTIGRAVITY_FALLBACK_MODEL_NAMES = {
  'gemini-4-neon': 'Gemini Neon',
  'gemini-4-carbon': 'Gemini Carbon',
  'gemini-helium': 'Gemini Helium',
  'gemini-4-hydrogen': 'Gemini Hydrogen',
  'gemini-pro-orchestrator-neon': 'Orchestrator (Neon)',
  'gemini-pro-orchestrator': 'Orchestrator (Carbon)',
  'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
}

const analyticsMemoryCache = new Map() // cacheFile -> { loaded, entries: Map }

function dshHomeDir() {
  const configured = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() ? process.env.DSH_HOME.trim() : ''
  return configured || path.join(os.homedir(), '.dsh')
}

function loadAntigravityModelNames() {
  const map = new Map(Object.entries(ANTIGRAVITY_FALLBACK_MODEL_NAMES))
  try {
    const catalogFile = path.join(dshHomeDir(), 'antigravity-bridge', 'native-sessions.json.catalog.json')
    const raw = JSON.parse(fs.readFileSync(catalogFile, 'utf8'))
    const entries = Array.isArray(raw && raw.entries) ? raw.entries : []
    for (const item of entries) {
      if (item && typeof item.id === 'string' && item.id.trim()) {
        const id = item.id.trim()
        const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : id
        map.set(id, name)
      }
    }
  } catch {}
  return map
}

function isAntigravityProviderId(provider) {
  if (typeof provider !== 'string' || !provider) return false
  return provider === 'antigravity-commander' || provider.startsWith('antigravity')
}

function roundPct(part, total) {
  if (!total || total <= 0 || !part || part <= 0) return 0
  return Math.round((part / total) * 1000) / 10
}

function buildParticipationTriple(antigravity, dshSelf, subagent) {
  const ag = Math.max(0, Number(antigravity) || 0)
  const dsh = Math.max(0, Number(dshSelf) || 0)
  const sub = Math.max(0, Number(subagent) || 0)
  const total = ag + dsh + sub
  if (total <= 0) {
    return { antigravity: 0, dshSelf: 0, subagent: 0, total: 0, agPct: 0, dshPct: 0, subagentPct: 0 }
  }
  return {
    antigravity: ag,
    dshSelf: dsh,
    subagent: sub,
    total,
    agPct: roundPct(ag, total),
    dshPct: roundPct(dsh, total),
    subagentPct: roundPct(sub, total),
  }
}

function getAnalyticsCacheStore() {
  const cacheFile = minimaxQuotaPluginFile(ANTIGRAVITY_ANALYTICS_CACHE_FILE)
  let store = analyticsMemoryCache.get(cacheFile)
  if (!store) {
    store = { loaded: false, entries: new Map(), cacheFile }
    analyticsMemoryCache.set(cacheFile, store)
  }
  if (!store.loaded) {
    store.loaded = true
    try {
      const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
      if (raw && raw.version === ANTIGRAVITY_ANALYTICS_SCHEMA_VERSION && raw.entries && typeof raw.entries === 'object') {
        for (const [k, v] of Object.entries(raw.entries)) {
          if (v && typeof v === 'object' && v.data && typeof v.mtimeMs === 'number' && typeof v.sizeBytes === 'number') {
            store.entries.set(k, v)
          }
        }
      }
    } catch {}
  }
  return store
}

function saveAnalyticsCacheStore(store) {
  try {
    fs.mkdirSync(path.dirname(store.cacheFile), { recursive: true })
    const payload = {
      version: ANTIGRAVITY_ANALYTICS_SCHEMA_VERSION,
      updatedAt: Date.now(),
      entries: Object.fromEntries(store.entries),
    }
    const text = JSON.stringify(payload)
    const tmp = `${store.cacheFile}.${process.pid}.${Math.random().toString(16).slice(2, 8)}.tmp`
    fs.writeFileSync(tmp, text, 'utf8')
    try {
      fs.renameSync(tmp, store.cacheFile)
    } catch {
      fs.writeFileSync(store.cacheFile, text, 'utf8')
      try { fs.unlinkSync(tmp) } catch {}
    }
  } catch {}
}

function extractTextFromBlocks(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .map((b) => (b && b.type === 'text' && typeof b.text === 'string' ? b.text : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseSessionAnalyticsFile(item) {
  const compressed = fs.readFileSync(item.filePath)
  const rawText = zlib.zstdDecompressSync(compressed).toString('utf8')
  const lines = rawText.split(/\r?\n/)

  let sessionId = item.sessionId
  let parentSessionId = ''
  let isSubagent = false
  let createdAt = item.mtimeMs
  let title = ''
  let fallbackTitle = ''
  let currentProvider = ''
  let currentModel = ''

  let totalTurns = 0
  let inTurn = false
  let turnHasAgProvider = false
  let turnHasAgTool = false
  const turnAgModels = new Set()
  const turnDshModels = new Set()

  let agTurns = 0
  let dshTurns = 0
  let subagentTurns = 0

  let totalSteps = 0
  let agCommanderSteps = 0
  let agBridgeGuidedSteps = 0
  let dshAutonomousSteps = 0
  let subagentSteps = 0

  let totalToolCalls = 0
  let agBridgeToolCalls = 0
  let agSendCalls = 0
  let agGuidedToolCalls = 0
  let dshAutonomousToolCalls = 0
  let subagentToolCalls = 0
  let subagentSpawnCalls = 0

  const stepsByModel = {}
  const toolsByModel = {}
  const turnsByAgModel = {}
  const turnsByDshModel = {}
  const agToolModels = {}

  const flushTurn = () => {
    if (!inTurn) return
    totalTurns += 1
    if (isSubagent) {
      subagentTurns += 1
    } else if (turnHasAgProvider || turnHasAgTool) {
      agTurns += 1
    } else {
      dshTurns += 1
    }
    for (const m of turnAgModels) turnsByAgModel[m] = (turnsByAgModel[m] || 0) + 1
    for (const m of turnDshModels) turnsByDshModel[m] = (turnsByDshModel[m] || 0) + 1
    inTurn = false
    turnHasAgProvider = false
    turnHasAgTool = false
    turnAgModels.clear()
    turnDshModels.clear()
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line) continue
    // Fast pre-filter before JSON.parse to keep cold scans fast
    if (line.includes('"type":"tool/result"') || line.includes('"type":"image/offload"')) continue
    const wantUser = !fallbackTitle && line.includes('"type":"user/message"')
    if (
      !wantUser
      && !line.includes('"type":"session"')
      && !line.includes('"type":"session/title"')
      && !line.includes('"type":"turn/start"')
      && !line.includes('"type":"request/context"')
      && !line.includes('"type":"request/header"')
      && !line.includes('"type":"assistant/message"')
      && !line.includes('"type":"tool/call"')
    ) {
      continue
    }

    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      continue
    }
    if (!ev || typeof ev !== 'object') continue
    const type = ev.type

    if (type === 'session') {
      if (typeof ev.id === 'string' && ev.id) sessionId = ev.id
      if (typeof ev.parentSession === 'string' && ev.parentSession) parentSessionId = ev.parentSession
      isSubagent = Boolean(ev.origin === 'subagent' || Number(ev.delegationDepth) > 0 || parentSessionId)
      if (typeof ev.createdAt === 'number' && Number.isFinite(ev.createdAt)) createdAt = ev.createdAt
    } else if (type === 'session/title') {
      const t = ev.data && typeof ev.data.title === 'string' ? ev.data.title.trim() : ''
      if (t) title = t
    } else if (type === 'user/message') {
      if (!fallbackTitle && ev.data && ev.data.source && ev.data.source.kind === 'user') {
        const text = extractTextFromBlocks(ev.data.content)
        if (text) fallbackTitle = text.slice(0, 60)
      }
    } else if (type === 'turn/start') {
      flushTurn()
      inTurn = true
    } else if (type === 'request/context') {
      const d = ev.data || {}
      if (typeof d.provider === 'string' && d.provider) currentProvider = d.provider
      if (typeof d.model === 'string' && d.model) currentModel = d.model
      if (isAntigravityProviderId(currentProvider)) {
        turnHasAgProvider = true
        if (currentModel) turnAgModels.add(currentModel)
      } else if (currentProvider && currentModel) {
        turnDshModels.add(`${currentProvider}/${currentModel}`)
      }
    } else if (type === 'request/header') {
      const cfg = ev.data && ev.data.header && ev.data.header.config ? ev.data.header.config : null
      if (cfg) {
        if (typeof cfg.provider === 'string' && cfg.provider) currentProvider = cfg.provider
        if (typeof cfg.model === 'string' && cfg.model) currentModel = cfg.model
        if (isAntigravityProviderId(currentProvider)) {
          turnHasAgProvider = true
          if (currentModel) turnAgModels.add(currentModel)
        } else if (currentProvider && currentModel) {
          turnDshModels.add(`${currentProvider}/${currentModel}`)
        }
      }
    } else if (type === 'assistant/message') {
      if (!inTurn) inTurn = true
      totalSteps += 1
      const modelKey = currentProvider && currentModel ? `${currentProvider}/${currentModel}` : (currentModel || currentProvider || 'unknown/unknown')
      stepsByModel[modelKey] = (stepsByModel[modelKey] || 0) + 1
      if (isSubagent) {
        subagentSteps += 1
        if (currentProvider && currentModel && !isAntigravityProviderId(currentProvider)) turnDshModels.add(modelKey)
      } else if (isAntigravityProviderId(currentProvider)) {
        agCommanderSteps += 1
        turnHasAgProvider = true
        if (currentModel) turnAgModels.add(currentModel)
      } else if (turnHasAgTool) {
        agBridgeGuidedSteps += 1
        if (currentProvider && currentModel) turnDshModels.add(modelKey)
      } else {
        dshAutonomousSteps += 1
        if (currentProvider && currentModel) turnDshModels.add(modelKey)
      }
    } else if (type === 'tool/call') {
      if (!inTurn) inTurn = true
      const d = ev.data || {}
      const name = typeof d.name === 'string' ? d.name : ''
      const modelKey = currentProvider && currentModel ? `${currentProvider}/${currentModel}` : (currentModel || currentProvider || 'unknown/unknown')
      toolsByModel[modelKey] = (toolsByModel[modelKey] || 0) + 1
      totalToolCalls += 1

      if (name.startsWith('antigravity_')) {
        agBridgeToolCalls += 1
        if (name === 'antigravity_send' || name === 'antigravity_run') {
          agSendCalls += 1
          turnHasAgTool = true
          let parsedArgs = null
          if (typeof d.arguments === 'string' && d.arguments) {
            try { parsedArgs = JSON.parse(d.arguments) } catch {}
          } else if (d.arguments && typeof d.arguments === 'object') {
            parsedArgs = d.arguments
          }
          const reqModel = parsedArgs && typeof parsedArgs.model === 'string' ? parsedArgs.model.trim() : ''
          if (reqModel) {
            agToolModels[reqModel] = (agToolModels[reqModel] || 0) + 1
            turnAgModels.add(reqModel)
          }
        }
      } else if (name === 'subagent' || name === 'subagent_fork') {
        subagentSpawnCalls += 1
        if (isSubagent) subagentToolCalls += 1
        else if (isAntigravityProviderId(currentProvider) || turnHasAgTool) agGuidedToolCalls += 1
        else dshAutonomousToolCalls += 1
      } else if (isSubagent) {
        subagentToolCalls += 1
      } else if (isAntigravityProviderId(currentProvider) || turnHasAgTool) {
        agGuidedToolCalls += 1
      } else {
        dshAutonomousToolCalls += 1
      }
    }
  }

  flushTurn()
  if (totalSteps > 0 && totalTurns === 0) {
    totalTurns = 1
    if (isSubagent) subagentTurns = 1
    else if (agCommanderSteps > 0 || agBridgeToolCalls > 0) agTurns = 1
    else dshTurns = 1
  }

  return {
    sessionId,
    workspaceSlug: item.workspaceSlug,
    parentSessionId,
    isSubagent,
    createdAt,
    updatedAt: item.mtimeMs,
    title: title || fallbackTitle || sessionId,
    totalTurns,
    agTurns,
    dshTurns,
    subagentTurns,
    totalSteps,
    agCommanderSteps,
    agBridgeGuidedSteps,
    dshAutonomousSteps,
    subagentSteps,
    totalToolCalls,
    agBridgeToolCalls,
    agSendCalls,
    agGuidedToolCalls,
    dshAutonomousToolCalls,
    subagentToolCalls,
    subagentSpawnCalls,
    stepsByModel,
    toolsByModel,
    turnsByAgModel,
    turnsByDshModel,
    agToolModels,
  }
}

function splitProviderModel(key) {
  const idx = String(key || '').indexOf('/')
  if (idx <= 0) return { provider: '', model: String(key || 'unknown') }
  return { provider: key.slice(0, idx), model: key.slice(idx + 1) }
}

function buildCommanderSessionSnapshot(picked) {
  if (!picked || typeof picked !== 'object') return null
  const phase = ANTIGRAVITY_COMMANDER_PHASES.includes(picked.phase) ? picked.phase : 'idle'
  const executor = picked.executor && typeof picked.executor === 'object'
    ? { provider: String(picked.executor.provider || ''), model: String(picked.executor.model || '') }
    : null
  const history = Array.isArray(picked.history)
    ? picked.history.slice(-10).map((item) => ({
      at: item && typeof item.at === 'string' ? item.at : '',
      phase: item && typeof item.phase === 'string' ? item.phase : '',
      text: item && typeof item.text === 'string' ? item.text.slice(0, 240) : '',
    }))
    : []
  return {
    sessionId: picked.sessionId,
    phase,
    reason: typeof picked.reason === 'string' ? picked.reason.slice(0, 240) : '',
    commanderModel: typeof picked.commanderModel === 'string' ? picked.commanderModel : '',
    commanderName: typeof picked.commanderName === 'string' ? picked.commanderName : '',
    executor,
    since: typeof picked.since === 'string' ? picked.since : '',
    updatedAt: typeof picked.updatedAt === 'string' ? picked.updatedAt : '',
    execSteps: Number.isFinite(Number(picked.execSteps)) ? Number(picked.execSteps) : 0,
    checkinCount: Number.isFinite(Number(picked.checkinCount)) ? Number(picked.checkinCount) : 0,
    steerCount: Number.isFinite(Number(picked.steerCount)) ? Number(picked.steerCount) : 0,
    needsCheckin: Boolean(picked.needsCheckin),
    checkinReason: typeof picked.checkinReason === 'string' ? picked.checkinReason.slice(0, 240) : '',
    history,
  }
}

async function computeAntigravityAnalytics(ctx, allJobs, forceRefresh = false) {
  const modelNames = loadAntigravityModelNames()
  const modelDisplayName = (id) => modelNames.get(id) || id
  const sessionsRoot = path.join(dshHomeDir(), 'sessions')
  const discovered = []
  let wsDirs = []
  try {
    wsDirs = fs.readdirSync(sessionsRoot, { withFileTypes: true })
  } catch {}
  for (const ws of wsDirs) {
    if (!ws.isDirectory()) continue
    const wsPath = path.join(sessionsRoot, ws.name)
    let dirs = []
    try {
      dirs = fs.readdirSync(wsPath, { withFileTypes: true })
    } catch {
      continue
    }
    for (const d of dirs) {
      if (!d.isDirectory()) continue
      if (d.name.startsWith('mnemon-')) continue
      const filePath = path.join(wsPath, d.name, 'session.v4.jsonl.zstd')
      try {
        const stat = fs.statSync(filePath)
        discovered.push({
          sessionId: d.name,
          workspaceSlug: ws.name,
          filePath,
          mtimeMs: stat.mtimeMs,
          sizeBytes: stat.size,
        })
      } catch {}
    }
  }

  const store = getAnalyticsCacheStore()
  const parsedById = new Map()
  const liveIds = new Set()
  let cacheDirty = false
  let decompressedCount = 0

  for (const item of discovered) {
    liveIds.add(item.sessionId)
    const cached = store.entries.get(item.sessionId)
    if (!forceRefresh && cached && cached.mtimeMs === item.mtimeMs && cached.sizeBytes === item.sizeBytes && cached.data) {
      parsedById.set(cached.data.sessionId || item.sessionId, cached.data)
      continue
    }
    try {
      const data = parseSessionAnalyticsFile(item)
      store.entries.set(item.sessionId, { mtimeMs: item.mtimeMs, sizeBytes: item.sizeBytes, data })
      parsedById.set(data.sessionId || item.sessionId, data)
      cacheDirty = true
      decompressedCount += 1
      if (decompressedCount % 12 === 0) {
        await new Promise((resolve) => setImmediate(resolve))
      }
    } catch {
      if (cached && cached.data) parsedById.set(cached.data.sessionId || item.sessionId, cached.data)
    }
  }

  for (const cachedKey of [...store.entries.keys()]) {
    if (!liveIds.has(cachedKey)) {
      store.entries.delete(cachedKey)
      cacheDirty = true
    }
  }
  if (cacheDirty) saveAnalyticsCacheStore(store)

  // Read commander state table
  let commanderTable = {}
  try {
    const raw = JSON.parse(fs.readFileSync(antigravityCommanderStatePath(), 'utf8'))
    if (raw && raw.sessions && typeof raw.sessions === 'object') commanderTable = raw.sessions
  } catch {}

  let defaultExecutor = null
  try {
    const cfg = ctx ? readAntigravityCommanderExecutor(ctx) : null
    if (cfg && cfg.provider && cfg.model) defaultExecutor = cfg
  } catch {}

  // Group bridge jobs by normalized ownerKey
  const jobsByOwner = new Map()
  for (const job of Array.isArray(allJobs) ? allJobs : []) {
    const key = job.ownerKey || antigravityNormalizeAgent(job.ownerAgentId)
    if (!key) continue
    if (!jobsByOwner.has(key)) jobsByOwner.set(key, [])
    jobsByOwner.get(key).push(job)
  }

  // Resolve recursive parentSession chains to root top-level session
  const resolveRootId = (startId) => {
    let cur = startId
    const seen = new Set([cur])
    for (let depth = 0; depth < 5; depth += 1) {
      const node = parsedById.get(cur)
      if (!node || !node.parentSessionId || seen.has(node.parentSessionId)) break
      seen.add(node.parentSessionId)
      cur = node.parentSessionId
    }
    return cur
  }

  const childrenByRoot = new Map()
  let totalUserSessions = 0
  let totalSubagentSessions = 0
  for (const data of parsedById.values()) {
    if (data.isSubagent) {
      totalSubagentSessions += 1
      if (data.parentSessionId) {
        const rootId = resolveRootId(data.sessionId)
        if (rootId !== data.sessionId) {
          if (!childrenByRoot.has(rootId)) childrenByRoot.set(rootId, [])
          childrenByRoot.get(rootId).push(data)
        }
      }
    } else {
      totalUserSessions += 1
    }
  }

  // Merge helpers
  const ensureAgModel = (map, id) => {
    const clean = String(id || '').trim() || 'unknown'
    if (!map.has(clean)) {
      map.set(clean, { id: clean, name: modelDisplayName(clean), steps: 0, turns: 0, tools: 0, dispatches: 0 })
    }
    return map.get(clean)
  }
  const ensureDshModel = (map, key) => {
    const clean = String(key || 'unknown/unknown')
    if (!map.has(clean)) {
      const { provider, model } = splitProviderModel(clean)
      map.set(clean, {
        key: clean,
        provider,
        model,
        mainSteps: 0,
        guidedSteps: 0,
        subagentSteps: 0,
        totalSteps: 0,
        mainTurns: 0,
        subagentTurns: 0,
        totalTurns: 0,
        mainTools: 0,
        guidedTools: 0,
        subagentTools: 0,
        totalTools: 0,
      })
    }
    return map.get(clean)
  }

  const agSessions = []
  const aggAgModels = new Map()
  const aggDshModels = new Map()
  const aggSubagents = []
  let aggStepsAg = 0, aggStepsDsh = 0, aggStepsSub = 0
  let aggTurnsAg = 0, aggTurnsDsh = 0, aggTurnsSub = 0
  let aggToolsAg = 0, aggToolsDsh = 0, aggToolsSub = 0
  let aggAgCommanderSteps = 0, aggAgBridgeGuidedSteps = 0, aggDispatches = 0, aggBridgeToolCalls = 0, aggCheckins = 0, aggSteers = 0
  const modelCategoryCounts = new Map()

  for (const data of parsedById.values()) {
    if (data.isSubagent) continue
    const ownerKey = antigravityNormalizeAgent(data.sessionId)
    const jobs = jobsByOwner.get(ownerKey) || []
    const cmdRaw = commanderTable[data.sessionId] || Object.values(commanderTable).find((r) => r && antigravityNormalizeAgent(r.sessionId) === ownerKey) || null
    const cmdSnap = buildCommanderSessionSnapshot(cmdRaw)
    const children = childrenByRoot.get(data.sessionId) || []
    const childHasAg = children.some((c) => c.agCommanderSteps > 0 || c.agBridgeToolCalls > 0)
    const isAgSession = data.agTurns > 0
      || data.agCommanderSteps > 0
      || data.agBridgeToolCalls > 0
      || jobs.length > 0
      || (cmdSnap && cmdSnap.phase !== 'idle')
      || childHasAg
    if (!isAgSession) continue

    const agModelMap = new Map()
    const dshModelMap = new Map()

    // Determine executor fallback for antigravity-commander/* virtual model steps
    const execRef = cmdSnap && cmdSnap.executor && cmdSnap.executor.provider && cmdSnap.executor.model
      ? `${cmdSnap.executor.provider}/${cmdSnap.executor.model}`
      : (defaultExecutor ? `${defaultExecutor.provider}/${defaultExecutor.model}` : '')

    // Main session model steps & tools
    for (const [mKey, count] of Object.entries(data.stepsByModel || {})) {
      const { provider, model } = splitProviderModel(mKey)
      if (isAntigravityProviderId(provider)) {
        ensureAgModel(agModelMap, model).steps += count
        ensureAgModel(aggAgModels, model).steps += count
        if (execRef) {
          const dRow = ensureDshModel(dshModelMap, execRef)
          dRow.guidedSteps += count
          dRow.totalSteps += count
          const aRow = ensureDshModel(aggDshModels, execRef)
          aRow.guidedSteps += count
          aRow.totalSteps += count
        }
      } else {
        const dRow = ensureDshModel(dshModelMap, mKey)
        if (data.agBridgeGuidedSteps > 0) {
          dRow.mainSteps += count
        } else {
          dRow.mainSteps += count
        }
        dRow.totalSteps += count
        const aRow = ensureDshModel(aggDshModels, mKey)
        aRow.mainSteps += count
        aRow.totalSteps += count
      }
    }
    // If bridge-guided steps occurred, move proportional share from mainSteps -> guidedSteps for clarity
    if (data.agBridgeGuidedSteps > 0) {
      let rem = data.agBridgeGuidedSteps
      for (const dRow of dshModelMap.values()) {
        if (rem <= 0) break
        if (dRow.mainSteps > 0) {
          const take = Math.min(dRow.mainSteps, rem)
          dRow.mainSteps -= take
          dRow.guidedSteps += take
          const aRow = aggDshModels.get(dRow.key)
          if (aRow) {
            aRow.mainSteps = Math.max(0, aRow.mainSteps - take)
            aRow.guidedSteps += take
          }
          rem -= take
        }
      }
    }

    for (const [mKey, count] of Object.entries(data.toolsByModel || {})) {
      const { provider, model } = splitProviderModel(mKey)
      if (isAntigravityProviderId(provider)) {
        ensureAgModel(agModelMap, model).tools += count
        ensureAgModel(aggAgModels, model).tools += count
        if (execRef) {
          const dRow = ensureDshModel(dshModelMap, execRef)
          dRow.guidedTools += count
          dRow.totalTools += count
          const aRow = ensureDshModel(aggDshModels, execRef)
          aRow.guidedTools += count
          aRow.totalTools += count
        }
      } else {
        const dRow = ensureDshModel(dshModelMap, mKey)
        dRow.mainTools += count
        dRow.totalTools += count
        const aRow = ensureDshModel(aggDshModels, mKey)
        aRow.mainTools += count
        aRow.totalTools += count
      }
    }
    for (const [mId, count] of Object.entries(data.turnsByAgModel || {})) {
      ensureAgModel(agModelMap, mId).turns += count
      ensureAgModel(aggAgModels, mId).turns += count
    }
    for (const [mKey, count] of Object.entries(data.turnsByDshModel || {})) {
      const dRow = ensureDshModel(dshModelMap, mKey)
      dRow.mainTurns += count
      dRow.totalTurns += count
      const aRow = ensureDshModel(aggDshModels, mKey)
      aRow.mainTurns += count
      aRow.totalTurns += count
    }
    for (const [mId, count] of Object.entries(data.agToolModels || {})) {
      ensureAgModel(agModelMap, mId).dispatches += count
      ensureAgModel(aggAgModels, mId).dispatches += count
    }
    // Merge bridge jobs (authoritative dispatch count when present)
    const jobCountByModel = new Map()
    for (const j of jobs) {
      if (j.model) jobCountByModel.set(j.model, (jobCountByModel.get(j.model) || 0) + 1)
    }
    for (const [mId, jc] of jobCountByModel.entries()) {
      const row = ensureAgModel(agModelMap, mId)
      if (jc > row.dispatches) {
        const diff = jc - row.dispatches
        row.dispatches = jc
        ensureAgModel(aggAgModels, mId).dispatches += diff
      }
    }

    // Roll up child subagents
    let subSteps = 0, subTurns = 0, subTools = 0
    const subSummaries = []
    for (const child of children) {
      subSteps += child.totalSteps
      subTurns += child.totalTurns
      subTools += child.totalToolCalls
      const childModels = Object.entries(child.stepsByModel || {})
        .sort((a, b) => b[1] - a[1])
        .map(([key, steps]) => ({ key, steps, tools: child.toolsByModel[key] || 0 }))
      for (const [mKey, count] of Object.entries(child.stepsByModel || {})) {
        const dRow = ensureDshModel(dshModelMap, mKey)
        dRow.subagentSteps += count
        dRow.totalSteps += count
        const aRow = ensureDshModel(aggDshModels, mKey)
        aRow.subagentSteps += count
        aRow.totalSteps += count
      }
      for (const [mKey, count] of Object.entries(child.toolsByModel || {})) {
        const dRow = ensureDshModel(dshModelMap, mKey)
        dRow.subagentTools += count
        dRow.totalTools += count
        const aRow = ensureDshModel(aggDshModels, mKey)
        aRow.subagentTools += count
        aRow.totalTools += count
      }
      for (const [mKey, count] of Object.entries(child.turnsByDshModel || {})) {
        const dRow = ensureDshModel(dshModelMap, mKey)
        dRow.subagentTurns += count
        dRow.totalTurns += count
        const aRow = ensureDshModel(aggDshModels, mKey)
        aRow.subagentTurns += count
        aRow.totalTurns += count
      }
      const subItem = {
        sessionId: child.sessionId,
        parentSessionId: data.sessionId,
        parentTitle: data.title,
        title: child.title,
        updatedAt: child.updatedAt,
        steps: child.totalSteps,
        turns: child.totalTurns,
        tools: child.totalToolCalls,
        primaryModel: childModels[0] ? childModels[0].key : 'unknown/unknown',
        models: childModels,
      }
      subSummaries.push(subItem)
      aggSubagents.push(subItem)
    }
    subSummaries.sort((a, b) => b.steps - a.steps || b.tools - a.tools)

    const sessionAgSteps = data.agCommanderSteps + data.agBridgeGuidedSteps
    const sessionDshSteps = data.dshAutonomousSteps
    const sessionAgTools = data.agBridgeToolCalls + data.agGuidedToolCalls
    const sessionDshTools = data.dshAutonomousToolCalls
    const dispatches = Math.max(data.agSendCalls, jobs.length)
    const checkins = cmdSnap ? cmdSnap.checkinCount : 0
    const steers = cmdSnap ? cmdSnap.steerCount : 0

    const breakdown = {
      agCommanderSteps: data.agCommanderSteps,
      agBridgeGuidedSteps: data.agBridgeGuidedSteps,
      agDirectDispatches: dispatches,
      agBridgeToolCalls: data.agBridgeToolCalls,
      checkinCount: checkins,
      steerCount: steers,
      subagentCount: subSummaries.length,
    }

    const agModelsArr = [...agModelMap.values()].sort((a, b) => (b.steps + b.dispatches * 5 + b.turns * 3) - (a.steps + a.dispatches * 5 + a.turns * 3))
    const dshModelsArr = [...dshModelMap.values()].sort((a, b) => b.totalSteps - a.totalSteps || b.totalTools - a.totalTools)
    const agModelIds = agModelsArr.map((m) => m.id)
    for (const mId of agModelIds) {
      modelCategoryCounts.set(mId, (modelCategoryCounts.get(mId) || 0) + 1)
    }
    const primaryAg = agModelsArr[0] || { id: 'bridge-only', name: '仅桥接工具' }
    const recentJobs = jobs.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, 8)
    const latestTs = Math.max(data.updatedAt || 0, recentJobs[0] ? recentJobs[0].updatedAt || recentJobs[0].createdAt || 0 : 0, cmdSnap ? antigravityTimestampMs(cmdSnap.updatedAt) : 0)

    aggStepsAg += sessionAgSteps; aggStepsDsh += sessionDshSteps; aggStepsSub += subSteps
    aggTurnsAg += data.agTurns; aggTurnsDsh += data.dshTurns; aggTurnsSub += subTurns
    aggToolsAg += sessionAgTools; aggToolsDsh += sessionDshTools; aggToolsSub += subTools
    aggAgCommanderSteps += data.agCommanderSteps
    aggAgBridgeGuidedSteps += data.agBridgeGuidedSteps
    aggDispatches += dispatches
    aggBridgeToolCalls += data.agBridgeToolCalls
    aggCheckins += checkins
    aggSteers += steers

    agSessions.push({
      sessionId: data.sessionId,
      title: data.title,
      updatedAt: latestTs,
      createdAt: data.createdAt,
      participation: {
        steps: buildParticipationTriple(sessionAgSteps, sessionDshSteps, subSteps),
        turns: buildParticipationTriple(data.agTurns, data.dshTurns, subTurns),
        tools: buildParticipationTriple(sessionAgTools, sessionDshTools, subTools),
        breakdown,
      },
      antigravityModels: agModelsArr,
      dshModels: dshModelsArr,
      subagents: subSummaries,
      categories: {
        primaryAgModel: primaryAg.id,
        primaryAgModelName: primaryAg.name,
        agModelIds,
        hasSubagents: subSummaries.length > 0,
        phase: cmdSnap ? cmdSnap.phase : 'idle',
      },
      commander: cmdSnap,
      recentJobs,
    })
  }

  agSessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  aggSubagents.sort((a, b) => b.steps - a.steps || b.tools - a.tools)

  const modelCategories = [...modelCategoryCounts.entries()]
    .map(([id, sessionCount]) => ({ id, name: modelDisplayName(id), sessionCount }))
    .sort((a, b) => b.sessionCount - a.sessionCount || a.name.localeCompare(b.name))

  return {
    workspaceTotals: {
      totalUserSessions,
      antigravitySessionCount: agSessions.length,
      totalSubagentSessions,
    },
    modelCategories,
    aggregate: {
      participation: {
        steps: buildParticipationTriple(aggStepsAg, aggStepsDsh, aggStepsSub),
        turns: buildParticipationTriple(aggTurnsAg, aggTurnsDsh, aggTurnsSub),
        tools: buildParticipationTriple(aggToolsAg, aggToolsDsh, aggToolsSub),
        breakdown: {
          agCommanderSteps: aggAgCommanderSteps,
          agBridgeGuidedSteps: aggAgBridgeGuidedSteps,
          agDirectDispatches: aggDispatches,
          agBridgeToolCalls: aggBridgeToolCalls,
          checkinCount: aggCheckins,
          steerCount: aggSteers,
          subagentCount: aggSubagents.length,
        },
      },
      antigravityModels: [...aggAgModels.values()].sort((a, b) => (b.steps + b.dispatches * 5 + b.turns * 3) - (a.steps + a.dispatches * 5 + a.turns * 3)),
      dshModels: [...aggDshModels.values()].sort((a, b) => b.totalSteps - a.totalSteps || b.totalTools - a.totalTools),
      subagents: aggSubagents,
    },
    sessions: agSessions,
  }
}

function clampCommanderInt(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

function normalizeCommanderModeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const mode = typeof src.mode === 'string' && VALID_COMMANDER_MODES.includes(src.mode) ? src.mode : 'both'
  return {
    mode,
    checkinEveryNSteps: clampCommanderInt(src.checkinEveryNSteps, 4, 1, 20),
    errorCheckinThreshold: clampCommanderInt(src.errorCheckinThreshold, 2, 1, 10),
    maxCheckinsPerTurn: clampCommanderInt(src.maxCheckinsPerTurn, 6, 1, 20),
    liveWatchErrorCheckin: Boolean(src.liveWatchErrorCheckin),
    updatedAt: typeof src.updatedAt === 'number' && Number.isFinite(src.updatedAt) ? src.updatedAt : 0,
  }
}

function readAntigravityCommanderMode() {
  try {
    const raw = JSON.parse(fs.readFileSync(minimaxQuotaPluginFile(ANTIGRAVITY_COMMANDER_MODE_FILE), 'utf8'))
    return normalizeCommanderModeConfig(raw)
  } catch {
    return normalizeCommanderModeConfig(null)
  }
}

function writeAntigravityCommanderMode(body) {
  const normalized = normalizeCommanderModeConfig({ ...body, updatedAt: Date.now() })
  const file = minimaxQuotaPluginFile(ANTIGRAVITY_COMMANDER_MODE_FILE)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const text = `${JSON.stringify(normalized, null, 2)}\n`
  const tmp = `${file}.${process.pid}.${Math.random().toString(16).slice(2, 10)}.tmp`
  try {
    fs.writeFileSync(tmp, text, 'utf8')
    try {
      fs.renameSync(tmp, file)
      return normalized
    } catch {
      fs.writeFileSync(file, text, 'utf8')
      try { fs.unlinkSync(tmp) } catch {}
      return normalized
    }
  } catch {
    try { fs.unlinkSync(tmp) } catch {}
    fs.writeFileSync(file, text, 'utf8')
    return normalized
  }
}

export async function handleAntigravityMode(req, res) {
  const method = req.method || 'GET'
  if (method === 'GET') {
    sendJson(res, 200, { ok: true, config: readAntigravityCommanderMode() })
    return
  }
  if (method === 'POST') {
    let body = null
    try {
      body = await readJsonBody(req)
    } catch {
      sendJson(res, 400, { ok: false, code: 'INVALID_REQUEST' })
      return
    }
    if (!body || typeof body !== 'object' || !VALID_COMMANDER_MODES.includes(body.mode)) {
      sendJson(res, 400, { ok: false, code: 'INVALID_MODE', message: 'mode must be auto_checkin, live_watch, or both' })
      return
    }
    try {
      const saved = writeAntigravityCommanderMode(body)
      sendJson(res, 200, { ok: true, config: saved })
    } catch (error) {
      sendJson(res, 500, { ok: false, code: 'STATE_WRITE_FAILED', message: error && error.message ? String(error.message).slice(0, 200) : '' })
    }
    return
  }
  return methodNotAllowed(res, 'GET, POST')
}

function antigravityCommanderStatePath() {
  const configured = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() ? process.env.DSH_HOME.trim() : ''
  const home = configured || path.join(os.homedir(), '.dsh')
  return path.join(home, 'plugins', 'minimax-quota', ANTIGRAVITY_COMMANDER_STATE_FILE)
}

/** Read the commander gate snapshot (current phase per session) for the sidebar page. */
function readAntigravityCommanderSnapshot(wantedAgent) {
  try {
    const raw = JSON.parse(fs.readFileSync(antigravityCommanderStatePath(), 'utf8'))
    const table = raw && raw.sessions && typeof raw.sessions === 'object' ? raw.sessions : {}
    const rows = Object.values(table).filter((row) => row && typeof row === 'object' && typeof row.sessionId === 'string')
    if (rows.length === 0) return null
    let picked = null
    if (wantedAgent) {
      picked = rows.find((row) => row.sessionId === wantedAgent || antigravityNormalizeAgent(row.sessionId) === wantedAgent) || null
    } else {
      picked = rows.slice().sort((a, b) => (antigravityTimestampMs(b.updatedAt) || 0) - (antigravityTimestampMs(a.updatedAt) || 0))[0] || null
    }
    if (!picked) return null
    const phase = ANTIGRAVITY_COMMANDER_PHASES.includes(picked.phase) ? picked.phase : 'idle'
    const executor = picked.executor && typeof picked.executor === 'object' ? { provider: String(picked.executor.provider || ''), model: String(picked.executor.model || '') } : null
    const history = Array.isArray(picked.history) ? picked.history.slice(-10).map((item) => ({
      at: item && typeof item.at === 'string' ? item.at : '',
      phase: item && typeof item.phase === 'string' ? item.phase : '',
      text: item && typeof item.text === 'string' ? item.text.slice(0, 240) : '',
    })) : []
    return {
      sessionId: picked.sessionId,
      phase,
      reason: typeof picked.reason === 'string' ? picked.reason.slice(0, 240) : '',
      commanderModel: typeof picked.commanderModel === 'string' ? picked.commanderModel : '',
      commanderName: typeof picked.commanderName === 'string' ? picked.commanderName : '',
      executor,
      since: typeof picked.since === 'string' ? picked.since : '',
      updatedAt: typeof picked.updatedAt === 'string' ? picked.updatedAt : '',
      execSteps: Number.isFinite(Number(picked.execSteps)) ? Number(picked.execSteps) : 0,
      checkinCount: Number.isFinite(Number(picked.checkinCount)) ? Number(picked.checkinCount) : 0,
      steerCount: Number.isFinite(Number(picked.steerCount)) ? Number(picked.steerCount) : 0,
      needsCheckin: Boolean(picked.needsCheckin),
      checkinReason: typeof picked.checkinReason === 'string' ? picked.checkinReason.slice(0, 240) : '',
      history,
    }
  } catch { return null }
}

export async function handleAntigravityActivity(ctxOrReq, reqOrRes, maybeRes) {
  const hasCtx = maybeRes !== undefined
  const ctx = hasCtx ? ctxOrReq : null
  const req = hasCtx ? reqOrRes : ctxOrReq
  const res = hasCtx ? maybeRes : reqOrRes
  if ((req.method || 'GET') !== 'GET') return methodNotAllowed(res, 'GET')
  let url
  try {
    url = new URL(req.url || '/', 'http://localhost')
  } catch {
    url = new URL('http://localhost/')
  }
  const wantedAgent = antigravityNormalizeAgent(url.searchParams.get('agent') || '')
  const forceRefresh = url.searchParams.get('refresh') === '1'
  const limitRaw = Number.parseInt(url.searchParams.get('limit') || '', 10)
  const limit = Number.isFinite(limitRaw) ? Math.min(ANTIGRAVITY_ACTIVITY_MAX_LIMIT, Math.max(1, limitRaw)) : ANTIGRAVITY_ACTIVITY_DEFAULT_LIMIT
  const emptySummary = { total: 0, ok: 0, error: 0, notSent: 0, pending: 0, empty: 0, todayTotal: 0, todayOk: 0, todayError: 0, lastAt: 0, byModel: [] }
  const commander = readAntigravityCommanderSnapshot(wantedAgent)
  const commanderMode = readAntigravityCommanderMode()
  let state = null
  let bridgeError = null
  try {
    state = JSON.parse(fs.readFileSync(antigravityBridgeStatePath(), 'utf8'))
  } catch (error) {
    bridgeError = error
  }
  const rawJobs = state && state.jobs && typeof state.jobs === 'object' ? state.jobs : {}
  const all = []
  for (const key of Object.keys(rawJobs)) {
    const job = rawJobs[key]
    if (!job || typeof job !== 'object') continue
    all.push(summarizeAntigravityJob(job))
  }
  let analytics = null
  try {
    analytics = await computeAntigravityAnalytics(ctx, all, forceRefresh)
  } catch {}
  if (!state) {
    sendJson(res, 200, {
      ok: true,
      available: false,
      generatedAt: Date.now(),
      agent: wantedAgent || null,
      totalAvailable: 0,
      jobs: [],
      summary: emptySummary,
      commander,
      commanderMode,
      analytics,
      message: bridgeError && bridgeError.message ? `无法读取反重力状态文件：${String(bridgeError.message).slice(0, 160)}` : '尚无 Antigravity Bridge 状态文件',
    })
    return
  }
  const scoped = wantedAgent ? all.filter((row) => row.ownerKey === wantedAgent) : all
  const startOfDay = new Date()
  startOfDay.setHours(0, 0, 0, 0)
  const todayStart = startOfDay.getTime()
  const summary = { ...emptySummary, total: scoped.length }
  const byModel = new Map()
  for (const row of scoped) {
    if (row.state === 'ok') summary.ok += 1
    else if (row.state === 'error') summary.error += 1
    else if (row.state === 'notSent') summary.notSent += 1
    else if (row.state === 'empty') summary.empty += 1
    else summary.pending += 1
    if (row.createdAt >= todayStart) {
      summary.todayTotal += 1
      if (row.state === 'ok') summary.todayOk += 1
      else if (row.state === 'error') summary.todayError += 1
    }
    if (row.createdAt > summary.lastAt) summary.lastAt = row.createdAt
    const modelKey = row.model || '未知模型'
    const bucket = byModel.get(modelKey) || { model: modelKey, count: 0, ok: 0, error: 0 }
    bucket.count += 1
    if (row.state === 'ok') bucket.ok += 1
    else if (row.state === 'error') bucket.error += 1
    byModel.set(modelKey, bucket)
  }
  summary.byModel = [...byModel.values()].sort((a, b) => b.count - a.count || a.model.localeCompare(b.model))
  const sorted = scoped.slice().sort((a, b) => b.createdAt - a.createdAt || String(b.jobId).localeCompare(String(a.jobId)))
  sendJson(res, 200, {
    ok: true,
    available: true,
    generatedAt: Date.now(),
    agent: wantedAgent || null,
    totalAvailable: all.length,
    jobs: sorted.slice(0, limit),
    summary,
    commander,
    commanderMode,
    analytics,
  })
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

  const loginManager = createQianfanLoginManager(ctx, {
    credentialRef: qianfanRef,
    endpoint: qianfanEndpoint,
    browserPath: settings.browserPath,
    profileDir: settings.browserProfileDir,
  })
  ctx.effect(() => () => loginManager.dispose())


  ctx.inject(['webServer'], (webCtx) => {
    const register = (path, handler) => webCtx.effect(() => webCtx.webServer.register({ kind: 'exact', path, handler }))
    register('/plugins/minimax-quota/usage', (req, res) => handleMinimax(ctx, minimaxRef, minimaxEndpoint, req, res))
    register('/plugins/minimax-quota/qianfan-usage', (req, res) => handleQianfan(ctx, qianfanRef, qianfanEndpoint, req, res))
    register('/plugins/minimax-quota/copilot-usage', (req, res) => handleCopilotUsage(ctx, copilotUsageEndpoint, req, res))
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
    register('/plugins/minimax-quota/antigravity-models', (req, res) => handleAntigravityModels(ctx, req, res))
    register('/plugins/minimax-quota/antigravity-mode', (req, res) => handleAntigravityMode(req, res))
    register('/plugins/minimax-quota/antigravity-activity', (req, res) => handleAntigravityActivity(ctx, req, res))
    register('/plugins/minimax-quota/onboarding/status', (req, res) => handleOnboardingStatus(ctx, { minimax: minimaxRef, qianfan: qianfanApiKeyRef, qianfanCookie: qianfanRef }, req, res))
    register('/plugins/minimax-quota/onboarding/run', (req, res) => handleOnboardingRun(ctx, { minimax: minimaxRef, qianfan: qianfanApiKeyRef, qianfanCookie: qianfanRef }, req, res))
    register('/plugins/minimax-quota/onboarding/agy-login', (req, res) => handleOnboardingAgyLogin(req, res))
  })
}
