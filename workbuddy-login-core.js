/**
 * Shared WorkBuddy sign-in flow for dsh-qwen-search.
 *
 * Used by both `workbuddy-login.mjs` (terminal) and the plugin's settings UI:
 *   1. POST {base}/v2/plugin/auth/state?platform=workbuddy -> state + authUrl
 *   2. the user finishes the login in their browser
 *   3. GET  {base}/v2/plugin/auth/token?state=...         -> credentials
 *   4. best-effort profile lookup, then save the credential file
 *
 * The credential is stored at `$DSH_HOME/dsh-qwen-search/workbuddy-auth.json`
 * with mode 0600. It never leaves this machine.
 */
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const WORKBUDDY_CN_BASE = 'https://www.codebuddy.cn'
export const WORKBUDDY_GLOBAL_BASE = 'https://www.workbuddy.ai'
export const WORKBUDDY_API_PREFIX = '/v2/plugin'
export const WORKBUDDY_LOGIN_TIMEOUT_MS = 10 * 60 * 1000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function workBuddyBaseFor(region, base = '') {
  const explicit = String(base || '').trim()
  if (explicit) return explicit.replace(/\/+$/, '')
  return region === 'global' ? WORKBUDDY_GLOBAL_BASE : WORKBUDDY_CN_BASE
}

export function workBuddyAuthFile(env = process.env) {
  const home = env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'dsh-qwen-search', 'workbuddy-auth.json')
}

function envelopeData(document) {
  const data = document?.data
  return typeof data === 'object' && data !== null && !Array.isArray(data) ? data : {}
}

function firstString(source, keys) {
  for (const key of keys) {
    const value = source?.[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return ''
}

function jwtPayload(token) {
  try {
    const part = String(token).split('.')[1]
    if (!part) return {}
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
  } catch {
    return {}
  }
}

async function readJson(response) {
  try {
    const text = await response.text()
    const parsed = JSON.parse(text)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) return parsed
  } catch {
    // non-JSON
  }
  return undefined
}

/**
 * Ask WorkBuddy for a login state and the authorization URL to show the user.
 */
export async function startWorkBuddyLogin({ region = 'cn', base = '' } = {}) {
  const reg = region === 'global' ? 'global' : 'cn'
  const resolvedBase = workBuddyBaseFor(reg, base)
  let response
  try {
    response = await fetch(`${resolvedBase}${WORKBUDDY_API_PREFIX}/auth/state?platform=workbuddy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(30000),
    })
  } catch (error) {
    throw new Error(`could not reach ${resolvedBase}: ${String(error?.message ?? error)}`)
  }
  const stateDoc = await readJson(response)
  const stateData = envelopeData(stateDoc)
  const state = firstString(stateData, ['state', 'State'])
  if (!state) throw new Error(`the sign-in service did not issue a state (HTTP ${response.status})`)
  const authUrl = firstString(stateData, ['authUrl', 'auth_url', 'url', 'Url'])
    || `${resolvedBase}/login?state=${encodeURIComponent(state)}`
  return { region: reg, base: resolvedBase, state, authUrl }
}

/**
 * Poll the token endpoint once. Returns `{ done: false }` while the user has not
 * finished, or `{ done: true, credential }` once a token + profile were read.
 */
export async function pollWorkBuddyLoginOnce(session) {
  const pollResponse = await fetch(
    `${session.base}${WORKBUDDY_API_PREFIX}/auth/token?state=${encodeURIComponent(session.state)}`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30000) },
  )
  const doc = await readJson(pollResponse)
  if (!doc) return { done: false }
  const code = typeof doc.code === 'number' ? doc.code : -1
  if (code !== 0 && code !== 200) return { done: false }
  const tokenData = envelopeData(doc)
  const accessToken = firstString(tokenData, ['accessToken', 'access_token', 'AccessToken'])
  if (!accessToken) return { done: false }

  // Optional account profile (best effort).
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }
  const domain = firstString(tokenData, ['domain', 'Domain'])
  if (domain) headers['X-Domain'] = domain
  let profile = {}
  for (const path of [`${WORKBUDDY_API_PREFIX}/account`, `${WORKBUDDY_API_PREFIX}/login/account`]) {
    try {
      const r = await fetch(`${session.base}${path}`, { headers, signal: AbortSignal.timeout(30000) })
      const d = envelopeData(await readJson(r))
      if (firstString(d, ['uid', 'Uid', 'userId', 'UserID'])) { profile = d; break }
    } catch {
      // try next
    }
  }
  const jwt = jwtPayload(accessToken)
  const uid = firstString(profile, ['uid', 'Uid', 'userId', 'UserID']) || firstString(jwt, ['sub']) || 'workbuddy-login'
  const nickname = firstString(profile, ['nickname', 'NickName', 'ScreenName']) || firstString(jwt, ['nickname', 'preferredUsername'])
  const uin = firstString(profile, ['uin', 'Uin']) || firstString(jwt, ['uin'])
  const refreshToken = firstString(tokenData, ['refreshToken', 'refresh_token', 'RefreshToken'])
  const expiresIn = Number(tokenData.expiresIn ?? tokenData.expires_in)
  const expiresAt = Number(tokenData.expiresAt ?? tokenData.expires_at)
    || (Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : Date.now() + 3600 * 1000)

  return {
    done: true,
    credential: {
      version: 1,
      region: session.region,
      base: session.base,
      accountId: uid,
      nickname,
      uin,
      accessToken,
      refreshToken,
      expiresAt,
      savedAt: Date.now(),
    },
  }
}

/** Poll until the login completes or the 10-minute window closes. */
export async function waitForWorkBuddyLogin(session, { intervalMs = 2000, timeoutMs = WORKBUDDY_LOGIN_TIMEOUT_MS } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (Date.now() > deadline) throw new Error('login timed out after 10 minutes; run again')
    await sleep(intervalMs)
    try {
      const result = await pollWorkBuddyLoginOnce(session)
      if (result.done) return result
    } catch {
      // A transient network error: keep polling until the deadline.
    }
  }
}

/** Save the credential file (mode 0600) and return its path. */
export function saveWorkBuddyCredential(credential, env = process.env) {
  const file = workBuddyAuthFile(env)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(credential, null, 2), { mode: 0o600 })
  return file
}

/** Read the plugin-owned login record, or undefined when absent/unreadable. */
export function readWorkBuddyLoginRecord(env = process.env) {
  try {
    const parsed = JSON.parse(readFileSync(workBuddyAuthFile(env), 'utf8'))
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    // no plugin-owned login
  }
  return undefined
}

/** Remove the plugin-owned login record. Never touches another plugin's vault. */
export function clearWorkBuddyLoginRecord(env = process.env) {
  try {
    unlinkSync(workBuddyAuthFile(env))
    return true
  } catch {
    return false
  }
}
