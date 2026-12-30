/**
 * Shared WorkBuddy sign-in and account state for dsh-qwen-search.
 *
 * Used by `workbuddy-login.mjs` (terminal), the settings UI, and the search
 * router. Sign-in flow:
 *   1. POST {base}/v2/plugin/auth/state?platform=workbuddy -> state + authUrl
 *   2. the user finishes the login in their browser
 *   3. GET  {base}/v2/plugin/auth/token?state=...         -> credentials
 *   4. best-effort profile lookup, then save into the account list
 *
 * Plugin-owned accounts live in `$DSH_HOME/dsh-qwen-search/workbuddy-accounts.json`
 * (mode 0600); `workbuddy-auth.json` stays as a mirror of the active owned account
 * for older builds. WorkBuddy-plugin vault accounts are listed read-only.
 */
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const WORKBUDDY_CN_BASE = 'https://www.codebuddy.cn'
export const WORKBUDDY_GLOBAL_BASE = 'https://www.workbuddy.ai'
export const WORKBUDDY_API_PREFIX = '/v2/plugin'
export const WORKBUDDY_LOGIN_TIMEOUT_MS = 10 * 60 * 1000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function dshHome(env = process.env) {
  return env.DSH_HOME || join(homedir(), '.dsh')
}

function pluginDataDir(env = process.env) {
  return join(dshHome(env), 'dsh-qwen-search')
}

export function workBuddyBaseFor(region, base = '') {
  const explicit = String(base || '').trim()
  if (explicit) return explicit.replace(/\/+$/, '')
  return region === 'global' ? WORKBUDDY_GLOBAL_BASE : WORKBUDDY_CN_BASE
}

export function workBuddyAuthFile(env = process.env) {
  return join(pluginDataDir(env), 'workbuddy-auth.json')
}

export function workBuddyAccountsFile(env = process.env) {
  return join(pluginDataDir(env), 'workbuddy-accounts.json')
}

export function workBuddySettingsFile(env = process.env) {
  return join(pluginDataDir(env), 'settings.json')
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

function normalizeRecord(raw) {
  if (!raw || typeof raw !== 'object') return undefined
  if (typeof raw.accessToken !== 'string' || raw.accessToken.length <= 20) return undefined
  const region = raw.region === 'global' ? 'global' : 'cn'
  const accountId = typeof raw.accountId === 'string' && raw.accountId.trim()
    ? raw.accountId.trim()
    : 'workbuddy-login'
  return {
    version: 1,
    region,
    base: typeof raw.base === 'string' && raw.base ? raw.base : workBuddyBaseFor(region),
    accountId,
    nickname: typeof raw.nickname === 'string' ? raw.nickname : '',
    uin: typeof raw.uin === 'string' ? raw.uin : '',
    accessToken: raw.accessToken,
    refreshToken: typeof raw.refreshToken === 'string' ? raw.refreshToken : '',
    expiresAt: Number(raw.expiresAt) || 0,
    savedAt: Number(raw.savedAt) || Date.now(),
  }
}

/** Stable key for one plugin-owned account. */
export function ownAccountKey(record) {
  const region = record?.region === 'global' ? 'global' : 'cn'
  const accountId = typeof record?.accountId === 'string' && record.accountId.trim()
    ? record.accountId.trim()
    : 'workbuddy-login'
  return `own:${region}:${accountId}`
}

/** Read the legacy single-account file, or undefined when absent/unreadable. */
export function readWorkBuddyLoginRecord(env = process.env) {
  try {
    const parsed = JSON.parse(readFileSync(workBuddyAuthFile(env), 'utf8'))
    if (parsed && typeof parsed === 'object') return parsed
  } catch {
    // no legacy plugin-owned login
  }
  return undefined
}

/** Remove the legacy mirror file only. The account list is not touched. */
export function clearWorkBuddyLoginRecord(env = process.env) {
  try {
    unlinkSync(workBuddyAuthFile(env))
    return true
  } catch {
    return false
  }
}

/** Load plugin-owned accounts, migrating the legacy single-account file on read. */
export function loadOwnAccounts(env = process.env) {
  let store
  try {
    const parsed = JSON.parse(readFileSync(workBuddyAccountsFile(env), 'utf8'))
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.accounts)) store = parsed
  } catch {
    // no multi-account store yet
  }
  const accounts = []
  if (store) {
    const seen = new Set()
    for (const raw of store.accounts) {
      const record = normalizeRecord(raw)
      if (!record) continue
      const key = ownAccountKey(record)
      if (seen.has(key)) continue
      seen.add(key)
      accounts.push(record)
    }
  } else {
    const record = normalizeRecord(readWorkBuddyLoginRecord(env))
    if (record) accounts.push(record)
  }
  return {
    accounts,
    activeKey: store && typeof store.activeKey === 'string' ? store.activeKey : null,
  }
}

function writeOwnAccountStore(store, env = process.env) {
  const dir = pluginDataDir(env)
  mkdirSync(dir, { recursive: true })
  const accounts = store.accounts
  const payload = { version: 1, activeKey: store.activeKey ?? null, accounts }
  writeFileSync(workBuddyAccountsFile(env), JSON.stringify(payload, null, 2), { mode: 0o600 })
  const activeOwn = accounts.find((a) => ownAccountKey(a) === store.activeKey) || accounts[0]
  if (activeOwn) {
    writeFileSync(workBuddyAuthFile(env), JSON.stringify(activeOwn, null, 2), { mode: 0o600 })
  } else {
    try { unlinkSync(workBuddyAuthFile(env)) } catch {}
  }
}

/** Read accounts saved by dsh-connect-workbuddy (`workbuddy-vault`), read-only. */
export function readWorkBuddyVaultAccounts(env = process.env) {
  const home = env.DSH_HOME || join(homedir(), '.dsh')
  const root = env.DSH_WORKBUDDY_VAULT_DIR || join(home, 'workbuddy-vault')
  const out = []
  for (const region of ['cn', 'global']) {
    let files = []
    try { files = readdirSync(join(root, region)) } catch { continue }
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      try {
        const record = JSON.parse(readFileSync(join(root, region, file), 'utf8'))
        const token = record?.auth?.accessToken
        if (typeof token !== 'string' || token.length <= 20) continue
        const accountId = typeof record.accountId === 'string' && record.accountId
          ? record.accountId
          : file.replace(/\.json$/, '')
        const expiresAt = Number(record?.auth?.expiresAt)
        out.push({
          key: `vault:${region}:${accountId}`,
          source: 'workbuddy-plugin',
          region,
          accountId,
          nickname: typeof record?.account?.nickname === 'string' ? record.account.nickname : '',
          expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0,
          credential: { region, accessToken: token, accountId },
        })
      } catch {
        // Unreadable vault entry: try the next one.
      }
    }
  }
  return out
}

function parseWorkBuddyPluginCredential(record) {
  if (!record || typeof record !== 'object') return undefined
  const auth = record.auth && typeof record.auth === 'object' ? record.auth : record
  const identity = record.account && typeof record.account === 'object' ? record.account : record
  const accessToken = typeof auth.accessToken === 'string' ? auth.accessToken : ''
  if (accessToken.length <= 20) return undefined
  const jwt = jwtPayload(accessToken)
  const accountId = firstString(identity, ['uid', 'Uid', 'userId', 'UserID', 'accountId', 'id'])
    || firstString(jwt, ['sub']) || 'workbuddy-account'
  const nickname = firstString(identity, ['nickname', 'NickName', 'ScreenName', 'name'])
    || firstString(jwt, ['nickname', 'preferredUsername'])
  const expiresRaw = auth.expiresAt ?? auth.expiresAtMs
  const expiresAt = Number(expiresRaw)
  return {
    accessToken,
    accountId,
    nickname,
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0,
  }
}

/**
 * Read the per-region login copies written by dsh-go-workbuddy (and the
 * legacy dsh-connect-workbuddy copies):
 *   $DSH_HOME/.workbuddy-auth.cn.json
 *   $DSH_HOME/.workbuddy-auth.global.json
 * Supports both `{ auth, account }` and flat credential documents. Read-only.
 */
export function readWorkBuddyOwnAuthAccounts(env = process.env) {
  const home = env.DSH_HOME || join(homedir(), '.dsh')
  const out = []
  for (const region of ['cn', 'global']) {
    try {
      const record = JSON.parse(readFileSync(join(home, `.workbuddy-auth.${region}.json`), 'utf8'))
      const parsed = parseWorkBuddyPluginCredential(record)
      if (!parsed) continue
      out.push({
        key: `workbuddy-auth:${region}:${parsed.accountId}`,
        source: 'workbuddy-plugin',
        region,
        accountId: parsed.accountId,
        nickname: parsed.nickname,
        expiresAt: parsed.expiresAt,
        credential: { region, accessToken: parsed.accessToken, accountId: parsed.accountId },
      })
    } catch {
      // No readable per-region login copy for this region.
    }
  }
  return out
}

function collectWorkBuddyPluginAccounts(env) {
  const primary = readWorkBuddyOwnAuthAccounts(env)
  const vault = readWorkBuddyVaultAccounts(env)
  const out = []
  const seenTokens = new Set()
  for (const entry of [...primary, ...vault]) {
    const token = entry?.credential?.accessToken
    if (typeof token !== 'string' || seenTokens.has(token)) continue
    seenTokens.add(token)
    out.push(entry)
  }
  return out
}

/**
 * All usable accounts: plugin-owned first, then accounts saved by
 * dsh-go-workbuddy / dsh-connect-workbuddy (per-region copies and the vault).
 * Exactly one entry has `active: true` (the stored choice, or the first owned
 * account, else the first WorkBuddy-plugin account).
 */
export function listWorkBuddyAccounts(env = process.env) {
  const store = loadOwnAccounts(env)
  const ownEntries = store.accounts.map((record) => ({
    key: ownAccountKey(record),
    source: 'plugin',
    region: record.region,
    accountId: record.accountId,
    nickname: record.nickname,
    expiresAt: record.expiresAt,
    credential: record,
  }))
  const pluginEntries = collectWorkBuddyPluginAccounts(env)
  const accounts = [...ownEntries, ...pluginEntries]
  const stored = store.activeKey
  const activeKey = accounts.some((a) => a.key === stored)
    ? stored
    : (ownEntries[0]?.key ?? pluginEntries[0]?.key ?? null)
  return accounts.map((a) => ({ ...a, active: a.key === activeKey }))
}

/** Insert or update one plugin-owned account and make it the active account. */
export function saveWorkBuddyAccount(credential, env = process.env) {
  const record = normalizeRecord(credential)
  if (!record) throw new Error('invalid WorkBuddy credential')
  const store = loadOwnAccounts(env)
  const key = ownAccountKey(record)
  const index = store.accounts.findIndex((a) => ownAccountKey(a) === key)
  if (index >= 0) store.accounts[index] = record
  else store.accounts.push(record)
  writeOwnAccountStore({ activeKey: key, accounts: store.accounts }, env)
  return key
}

/** Save an account and return the legacy mirror path (kept for CLI/log compatibility). */
export function saveWorkBuddyCredential(credential, env = process.env) {
  saveWorkBuddyAccount(credential, env)
  return workBuddyAuthFile(env)
}

/** Make the given account key (plugin-owned or WorkBuddy-plugin vault) the active one. */
export function selectWorkBuddyAccount(key, env = process.env) {
  const wanted = String(key || '')
  const accounts = listWorkBuddyAccounts(env)
  if (!accounts.some((a) => a.key === wanted)) {
    const error = new Error('account not found')
    error.statusCode = 404
    throw error
  }
  const store = loadOwnAccounts(env)
  writeOwnAccountStore({ activeKey: wanted, accounts: store.accounts }, env)
  return wanted
}

/** Remove one plugin-owned account; the vault is never modified. */
export function removeWorkBuddyAccount(key, env = process.env) {
  const wanted = String(key || '')
  const accounts = listWorkBuddyAccounts(env)
  const target = accounts.find((a) => a.key === wanted)
  if (!target) {
    const error = new Error('account not found')
    error.statusCode = 404
    throw error
  }
  if (target.source !== 'plugin') {
    const error = new Error('这个账号来自 WorkBuddy 插件（dsh-go-workbuddy / dsh-connect-workbuddy），请到 设置 → WorkBuddy（手机上的 WB 面板）里退出登录。')
    error.code = 'WORKBUDDY_ACCOUNT_READONLY'
    error.statusCode = 409
    throw error
  }
  const store = loadOwnAccounts(env)
  const index = store.accounts.findIndex((a) => ownAccountKey(a) === wanted)
  if (index < 0) {
    const error = new Error('account not found')
    error.statusCode = 404
    throw error
  }
  const previousActive = accounts.find((a) => a.active)?.key ?? null
  store.accounts.splice(index, 1)
  let activeKey = store.activeKey
  if (previousActive === wanted) {
    const nextOwn = store.accounts[Math.min(index, store.accounts.length - 1)] ?? store.accounts[0]
    activeKey = nextOwn ? ownAccountKey(nextOwn) : (collectWorkBuddyPluginAccounts(env)[0]?.key ?? null)
  }
  writeOwnAccountStore({ activeKey, accounts: store.accounts }, env)
  return target
}

/** Sign out the active account: only a plugin-owned account can be removed here. */
export function logoutWorkBuddyAccount(env = process.env) {
  const accounts = listWorkBuddyAccounts(env)
  const active = accounts.find((a) => a.active)
  if (!active) {
    const error = new Error('当前没有登录 WorkBuddy 账号')
    error.statusCode = 404
    throw error
  }
  return removeWorkBuddyAccount(active.key, env)
}

/** Master switch: whether the router may use WorkBuddy at all. Defaults to on. */
export function readWorkBuddySettings(env = process.env) {
  try {
    const parsed = JSON.parse(readFileSync(workBuddySettingsFile(env), 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch {
    // defaults
  }
  return {}
}

export function workBuddySearchEnabled(env = process.env) {
  return readWorkBuddySettings(env).workbuddyEnabled !== false
}

function writeWorkBuddySettings(settings, env = process.env) {
  mkdirSync(pluginDataDir(env), { recursive: true })
  writeFileSync(workBuddySettingsFile(env), JSON.stringify(settings, null, 2), { mode: 0o600 })
}

export function setWorkBuddySearchEnabled(enabled, env = process.env) {
  const settings = readWorkBuddySettings(env)
  settings.workbuddyEnabled = enabled !== false
  writeWorkBuddySettings(settings, env)
  return settings.workbuddyEnabled
}

/** Show or hide the "WorkBuddy 登录" entry in the Settings sidebar. Defaults to shown. */
export function workBuddySidebarVisible(env = process.env) {
  return readWorkBuddySettings(env).sidebarVisible !== false
}

export function setWorkBuddySidebarVisible(visible, env = process.env) {
  const settings = readWorkBuddySettings(env)
  settings.sidebarVisible = visible !== false
  writeWorkBuddySettings(settings, env)
  return settings.sidebarVisible
}

/** Whether this plugin has already tried the one-time dsh-go-workbuddy webSearch auto-config. */
export function workBuddyPluginAutoConfigDone(env = process.env) {
  return readWorkBuddySettings(env).workbuddyPluginAutoConfig === true
}

export function markWorkBuddyPluginAutoConfigDone(env = process.env) {
  const settings = readWorkBuddySettings(env)
  settings.workbuddyPluginAutoConfig = true
  writeWorkBuddySettings(settings, env)
  return true
}
