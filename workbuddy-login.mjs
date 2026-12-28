#!/usr/bin/env node
/**
 * WorkBuddy login helper for dsh-qwen-search.
 *
 * Starts the WorkBuddy sign-in flow, opens (or prints) the authorization URL,
 * and polls until the login completes. On success the credential is written to
 * `$DSH_HOME/dsh-qwen-search/workbuddy-auth.json` (mode 0600), which the search
 * router reads for its native WorkBuddy bridge.
 *
 * Usage:
 *   node workbuddy-login.mjs [--region cn|global] [--base URL] [--no-open]
 *
 * The account credential stays on this machine; never share the written file.
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

const CN_BASE = 'https://www.codebuddy.cn'
const GLOBAL_BASE = 'https://www.workbuddy.ai'
const API_PREFIX = '/v2/plugin'

function parseArgs(argv) {
  const args = { region: 'cn', base: '', noOpen: false, startOnly: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') args.help = true
    else if (a === '--region') args.region = argv[++i] || 'cn'
    else if (a === '--base') args.base = argv[++i] || ''
    else if (a === '--no-open') args.noOpen = true
    else if (a === '--start-only') args.startOnly = true
  }
  return args
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
    }
  } catch {
    // The URL is printed anyway.
  }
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

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log('Usage: node workbuddy-login.mjs [--region cn|global] [--base URL] [--no-open] [--start-only]')
    console.log('  --region cn|global   WorkBuddy region (default cn)')
    console.log('  --base URL           override authorization base URL')
    console.log('  --no-open            do not auto-open the browser')
    console.log('  --start-only         print the login URL and exit (debugging)')
    return
  }
  const region = args.region === 'global' ? 'global' : 'cn'
  const base = String(args.base || (region === 'global' ? GLOBAL_BASE : CN_BASE)).replace(/\/+$/, '')

  console.log(`Starting WorkBuddy login (${region}) via ${base} ...`)
  let response
  try {
    response = await fetch(`${base}${API_PREFIX}/auth/state?platform=workbuddy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(30000),
    })
  } catch (error) {
    throw new Error(`could not reach ${base}: ${String(error?.message ?? error)}`)
  }
  const stateDoc = await readJson(response)
  const stateData = envelopeData(stateDoc)
  const state = firstString(stateData, ['state', 'State'])
  if (!state) throw new Error(`the sign-in service did not issue a state (HTTP ${response.status})`)
  const authUrl = firstString(stateData, ['authUrl', 'auth_url', 'url', 'Url'])
    || `${base}/login?state=${encodeURIComponent(state)}`

  console.log('\n请在浏览器中打开下面的链接，完成 WorkBuddy 登录（扫码或账号登录）：\n')
  console.log(authUrl)
  console.log('\n登录完成后本程序会自动保存登录态。')
  if (args.startOnly) return
  if (!args.noOpen) openBrowser(authUrl)

  const deadline = Date.now() + 10 * 60 * 1000
  let tokenData
  let accessToken = ''
  for (;;) {
    if (Date.now() > deadline) throw new Error('login timed out after 10 minutes; run again')
    await sleep(2000)
    let pollResponse
    try {
      pollResponse = await fetch(`${base}${API_PREFIX}/auth/token?state=${encodeURIComponent(state)}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(30000),
      })
    } catch {
      continue
    }
    const doc = await readJson(pollResponse)
    if (!doc) continue
    const code = typeof doc.code === 'number' ? doc.code : -1
    if (code !== 0 && code !== 200) continue
    const data = envelopeData(doc)
    accessToken = firstString(data, ['accessToken', 'access_token', 'AccessToken'])
    if (!accessToken) continue
    tokenData = data
    break
  }

  // Optional account profile (best effort).
  const headers = { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }
  const domain = firstString(tokenData, ['domain', 'Domain'])
  if (domain) headers['X-Domain'] = domain
  let profile = {}
  for (const path of [`${API_PREFIX}/account`, `${API_PREFIX}/login/account`]) {
    try {
      const r = await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(30000) })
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
  const expiresAt = Number(tokenData.expiresAt ?? tokenData.expires_at) || (Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : Date.now() + 3600 * 1000)

  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const dir = join(home, 'dsh-qwen-search')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'workbuddy-auth.json')
  const record = {
    version: 1,
    region,
    base,
    accountId: uid,
    nickname,
    uin,
    accessToken,
    refreshToken,
    expiresAt,
    savedAt: Date.now(),
  }
  writeFileSync(file, JSON.stringify(record, null, 2), { mode: 0o600 })
  console.log(`\nWorkBuddy login saved${nickname ? ` (${nickname})` : ''}.`)
  console.log(`credential: ${file}`)
  console.log('dsh-qwen-search will now use WorkBuddy search first (no dsh-connect-workbuddy plugin needed).')
}

main().catch((error) => {
  console.error(`WorkBuddy login failed: ${String(error?.message ?? error)}`)
  process.exitCode = 1
})
