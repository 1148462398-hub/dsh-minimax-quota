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
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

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
