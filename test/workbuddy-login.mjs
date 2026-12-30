import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import {
  startWorkBuddyLogin,
  pollWorkBuddyLoginOnce,
  saveWorkBuddyCredential,
  saveWorkBuddyAccount,
  workBuddyAuthFile,
  workBuddyAccountsFile,
  listWorkBuddyAccounts,
  selectWorkBuddyAccount,
  removeWorkBuddyAccount,
  logoutWorkBuddyAccount,
  workBuddySearchEnabled,
  setWorkBuddySearchEnabled,
  workBuddySidebarVisible,
  setWorkBuddySidebarVisible,
  readWorkBuddyVaultAccounts,
  readWorkBuddyOwnAuthAccounts,
} from '../workbuddy-login-core.js'
import {
  createWorkBuddyLoginHandler,
  workBuddyLoginStatus,
  readWorkBuddyTokens,
  createRouterProvider,
  PROVIDER_ID,
} from '../index.js'

const root = mkdtempSync(join(tmpdir(), 'dsh-qwen-search-login-'))
const envA = { DSH_HOME: join(root, 'home-a'), DSH_WORKBUDDY_VAULT_DIR: join(root, 'home-a', 'vault') }
const envB = { DSH_HOME: join(root, 'home-b'), DSH_WORKBUDDY_VAULT_DIR: join(root, 'home-b', 'vault') }
process.env.DSH_HOME = envA.DSH_HOME
process.env.DSH_WORKBUDDY_VAULT_DIR = envA.DSH_WORKBUDDY_VAULT_DIR

// --- Mock WorkBuddy endpoints -------------------------------------------------
let stateSeq = 0
const readyStates = new Set()
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
globalThis.fetch = async (url, init) => {
  const target = String(url)
  if (target.includes('/v2/plugin/auth/state')) {
    assert.equal(init?.method, 'POST')
    const state = `st${++stateSeq}`
    return json({ code: 0, data: { state, authUrl: `https://www.codebuddy.cn/login?platform=workbuddy&state=${state}` } })
  }
  if (target.includes('/v2/plugin/auth/token')) {
    const state = new URL(target).searchParams.get('state')
    if (!readyStates.has(state)) return json({ code: 0, data: {} })
    return json({
      code: 0,
      data: {
        accessToken: `tok.${state}.${'a'.repeat(40)}`,
        refreshToken: `ref-${state}`,
        expiresIn: 3600,
        domain: 'www.codebuddy.cn',
      },
    })
  }
  if (target.includes('/v2/plugin/account')) {
    const auth = String(init?.headers?.Authorization || '')
    const match = /tok\.(st\d+)\./.exec(auth)
    assert.ok(match, `unexpected Authorization header: ${auth.slice(0, 20)}`)
    const n = Number(match[1].slice(2))
    return json({ code: 0, data: { uid: `uid-${n}`, nickname: n === 1 ? '测试账号' : `测试账号${n}`, uin: `1000${n}` } })
  }
  throw new Error(`unexpected fetch ${target}`)
}

// --- Core login flow ----------------------------------------------------------
const session = await startWorkBuddyLogin({ region: 'cn' })
assert.match(session.authUrl, new RegExp(`state=${session.state}`))
assert.equal((await pollWorkBuddyLoginOnce(session)).done, false)
readyStates.add(session.state)
const result = await pollWorkBuddyLoginOnce(session)
assert.equal(result.done, true)
assert.equal(result.credential.nickname, '测试账号')
assert.equal(result.credential.accountId, 'uid-1')
const mirror = saveWorkBuddyCredential(result.credential, envA)
assert.equal(mirror, workBuddyAuthFile(envA))
assert.ok(existsSync(mirror))
assert.ok(existsSync(workBuddyAccountsFile(envA)))
assert.equal(JSON.parse(readFileSync(mirror, 'utf8')).nickname, '测试账号')

let status = workBuddyLoginStatus(envA)
assert.equal(status.loggedIn, true)
assert.equal(status.workbuddyEnabled, true)
assert.equal(status.sidebarVisible, true)
assert.equal(status.source, 'plugin')
assert.equal(status.nickname, '测试账号')
assert.equal(status.accounts.length, 1)
assert.equal(status.accounts[0].key, 'own:cn:uid-1')
assert.equal(status.accounts[0].active, true)
assert.equal(status.accounts[0].canLogout, true)

// --- Multi-account list / switch / remove / logout -----------------------------
saveWorkBuddyAccount({
  version: 1, region: 'cn', base: 'https://www.codebuddy.cn', accountId: 'uid-2', nickname: '第二账号',
  accessToken: `tok.second.${'b'.repeat(40)}`, refreshToken: 'ref2', expiresAt: Date.now() + 3600000, savedAt: Date.now(),
}, envA)
let accounts = listWorkBuddyAccounts(envA)
assert.equal(accounts.length, 2)
assert.equal(accounts.find((a) => a.active).key, 'own:cn:uid-2')
let tokens = readWorkBuddyTokens(envA)
assert.equal(tokens[0].accountId, 'uid-2')
assert.equal(tokens[0].key, 'own:cn:uid-2')
assert.equal(JSON.parse(readFileSync(workBuddyAuthFile(envA), 'utf8')).accountId, 'uid-2')

selectWorkBuddyAccount('own:cn:uid-1', envA)
assert.equal(listWorkBuddyAccounts(envA).find((a) => a.active).key, 'own:cn:uid-1')
assert.equal(readWorkBuddyTokens(envA)[0].accountId, 'uid-1')

// Removing the active account switches to the remaining account.
removeWorkBuddyAccount('own:cn:uid-1', envA)
accounts = listWorkBuddyAccounts(envA)
assert.equal(accounts.length, 1)
assert.equal(accounts[0].key, 'own:cn:uid-2')
assert.equal(accounts[0].active, true)
assert.equal(JSON.parse(readFileSync(workBuddyAuthFile(envA), 'utf8')).accountId, 'uid-2')

logoutWorkBuddyAccount(envA)
assert.equal(listWorkBuddyAccounts(envA).length, 0)
assert.equal(workBuddyLoginStatus(envA).loggedIn, false)
assert.equal(existsSync(workBuddyAuthFile(envA)), false)

// --- Vault accounts are listed read-only --------------------------------------
mkdirSync(join(envA.DSH_WORKBUDDY_VAULT_DIR, 'cn'), { recursive: true })
writeFileSync(join(envA.DSH_WORKBUDDY_VAULT_DIR, 'cn', 'vault-acc.json'), JSON.stringify({
  version: 1, accountId: 'vault-acc', owner: 'plugin',
  auth: { accessToken: `tok.vault.${'c'.repeat(40)}`, expiresAt: Math.floor(Date.now() / 1000) + 3600 },
  account: { uid: 'vault-acc', nickname: '插件里的账号', uin: '123' },
}))
const vaultAccounts = readWorkBuddyVaultAccounts(envA)
assert.equal(vaultAccounts.length, 1)
assert.equal(vaultAccounts[0].source, 'workbuddy-plugin')
status = workBuddyLoginStatus(envA)
assert.equal(status.accounts.length, 1)
assert.equal(status.accounts[0].key, 'vault:cn:vault-acc')
assert.equal(status.accounts[0].nickname, '插件里的账号')
assert.equal(status.accounts[0].canLogout, false)
assert.equal(status.accounts[0].source, 'workbuddy-plugin')
assert.throws(() => logoutWorkBuddyAccount(envA), (e) => e.code === 'WORKBUDDY_ACCOUNT_READONLY' && e.statusCode === 409)
assert.throws(() => removeWorkBuddyAccount('vault:cn:vault-acc', envA), (e) => e.statusCode === 409)
assert.equal(readWorkBuddyTokens(envA)[0].key, 'vault:cn:vault-acc')
selectWorkBuddyAccount('vault:cn:vault-acc', envA)

// --- dsh-go-workbuddy / legacy per-region auth copies are read as well --------
const envC = { DSH_HOME: join(root, 'home-c'), DSH_WORKBUDDY_VAULT_DIR: join(root, 'home-c', 'vault') }
mkdirSync(envC.DSH_HOME, { recursive: true })
writeFileSync(join(envC.DSH_HOME, '.workbuddy-auth.cn.json'), JSON.stringify({
  version: 1, accountId: 'go-acc', owner: 'plugin',
  auth: { accessToken: `tok.go.${'d'.repeat(40)}`, expiresAt: Math.floor(Date.now() / 1000) + 3600 },
  account: { uid: 'go-acc', nickname: '手机上的账号' },
}))
writeFileSync(join(envC.DSH_HOME, '.workbuddy-auth.global.json'), JSON.stringify({
  accessToken: `tok.goglobal.${'e'.repeat(40)}`, refreshToken: '', expiresAt: Date.now() + 3600000,
  uid: 'go-global', nickname: '手机国际账号',
}))
const ownAuth = readWorkBuddyOwnAuthAccounts(envC)
assert.equal(ownAuth.length, 2)
assert.equal(ownAuth[0].key, 'workbuddy-auth:cn:go-acc')
assert.equal(ownAuth[0].nickname, '手机上的账号')
assert.equal(ownAuth[1].key, 'workbuddy-auth:global:go-global')
assert.equal(ownAuth[1].region, 'global')
const statusC = workBuddyLoginStatus(envC)
assert.equal(statusC.loggedIn, true)
assert.equal(statusC.source, 'workbuddy-plugin')
assert.equal(statusC.activeKey, 'workbuddy-auth:cn:go-acc')
assert.equal(statusC.accounts.length, 2)
assert.ok(statusC.accounts.every((a) => a.canLogout === false))
assert.equal(readWorkBuddyTokens(envC)[0].accountId, 'go-acc')
assert.equal(readWorkBuddyTokens(envC)[0].accessToken, `tok.go.${'d'.repeat(40)}`)
assert.throws(() => logoutWorkBuddyAccount(envC), (e) => e.code === 'WORKBUDDY_ACCOUNT_READONLY')
selectWorkBuddyAccount('workbuddy-auth:global:go-global', envC)
assert.equal(workBuddyLoginStatus(envC).activeKey, 'workbuddy-auth:global:go-global')
// Same account + token in the vault is deduplicated.
mkdirSync(join(envC.DSH_WORKBUDDY_VAULT_DIR, 'cn'), { recursive: true })
writeFileSync(join(envC.DSH_WORKBUDDY_VAULT_DIR, 'cn', 'go-acc.json'), JSON.stringify({
  version: 1, accountId: 'go-acc', owner: 'plugin',
  auth: { accessToken: `tok.go.${'d'.repeat(40)}`, expiresAt: Math.floor(Date.now() / 1000) + 3600 },
  account: { uid: 'go-acc', nickname: '手机上的账号' },
}))
assert.equal(
  listWorkBuddyAccounts(envC).filter((a) => a.region === 'cn' && a.accountId === 'go-acc').length,
  1,
)

// --- WorkBuddy-plugin (read-only) accounts take priority over own accounts ---
saveWorkBuddyAccount({
  version: 1, region: 'cn', base: 'https://www.codebuddy.cn', accountId: 'own-in-c', nickname: '本插件账号',
  accessToken: `tok.ownc.${'f'.repeat(40)}`, refreshToken: 'ref-c', expiresAt: Date.now() + 3600000, savedAt: Date.now(),
}, envC)
const mixedAccounts = listWorkBuddyAccounts(envC)
assert.equal(mixedAccounts.length, 3)
assert.equal(mixedAccounts.find((a) => a.active).source, 'workbuddy-plugin')
assert.ok(mixedAccounts.some((a) => a.source === 'plugin' && !a.active))
assert.equal(readWorkBuddyTokens(envC)[0].source, 'workbuddy-plugin')
selectWorkBuddyAccount('workbuddy-auth:global:go-global', envC)
assert.equal(workBuddyLoginStatus(envC).activeKey, 'workbuddy-auth:global:go-global')

// --- WorkBuddy master switch affects the router --------------------------------
assert.equal(workBuddySearchEnabled(envA), true)
let calls = []
const fakeWorkBuddy = {
  id: 'dsh-connect-workbuddy-search', available: () => true,
  async search() { calls.push('workbuddy'); return { sources: [], truncated: false } },
}
const fakeQwen = {
  id: PROVIDER_ID, available: () => true,
  async search() { calls.push('qwen'); return { sources: [], truncated: false } },
}
const router = createRouterProvider({
  web: { searchProviders: new Map([['dsh-connect-workbuddy-search', fakeWorkBuddy]]) },
  logger: { warn() {} },
}, fakeQwen)
setWorkBuddySearchEnabled(true, envA)
await router.search({ query: 'x', llmProvider: 'qwen-token-plan-cn' })
assert.deepEqual(calls, ['workbuddy'])
setWorkBuddySearchEnabled(false, envA)
assert.equal(workBuddyLoginStatus(envA).workbuddyEnabled, false)
await router.search({ query: 'x', llmProvider: 'qwen-token-plan-cn' })
assert.deepEqual(calls, ['workbuddy', 'qwen'])
assert.equal(workBuddySearchEnabled(envA), false)
setWorkBuddySearchEnabled(true, envA)
await router.search({ query: 'x', llmProvider: 'qwen-token-plan-cn' })
assert.deepEqual(calls, ['workbuddy', 'qwen', 'workbuddy'])

// --- Settings sidebar entry visibility setting --------------------------------
assert.equal(workBuddySidebarVisible(envA), true)
setWorkBuddySidebarVisible(false, envA)
assert.equal(workBuddySidebarVisible(envA), false)
assert.equal(workBuddyLoginStatus(envA).sidebarVisible, false)
setWorkBuddySidebarVisible(true, envA)
assert.equal(workBuddyLoginStatus(envA).sidebarVisible, true)

// --- Host route: status / start / poll / add / switch / logout / toggle --------
stateSeq = 0
readyStates.clear()
const handler = createWorkBuddyLoginHandler(envB)
function call({ method = 'GET', url = '/plugins/dsh-qwen-search/workbuddy-login', body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = body === undefined ? [] : [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]
    const req = Readable.from(chunks)
    req.method = method
    req.url = url
    req.headers = headers
    let statusCode = 200
    const out = []
    const res = {
      set statusCode(v) { statusCode = v },
      get statusCode() { return statusCode },
      setHeader() {},
      end(chunk) {
        if (chunk) out.push(Buffer.from(chunk))
        resolve({ status: statusCode, data: JSON.parse(Buffer.concat(out).toString('utf8')) })
      },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}
const host = '127.0.0.1:60299'
const sameOrigin = { origin: `http://${host}`, host, 'content-type': 'application/json' }
const postUrl = (action) => `/plugins/dsh-qwen-search/workbuddy-login?action=${action}`

let res = await call()
assert.equal(res.status, 200)
assert.equal(res.data.loggedIn, false)
assert.equal(res.data.workbuddyEnabled, true)
assert.equal(res.data.sidebarVisible, true)
assert.deepEqual(res.data.accounts, [])

const cross = await call({
  method: 'POST', url: postUrl('start'), body: { region: 'cn' },
  headers: { ...sameOrigin, origin: 'http://evil.example' },
})
assert.equal(cross.status, 403)

async function loginViaHandler() {
  const started = await call({ method: 'POST', url: postUrl('start'), body: { region: 'cn' }, headers: sameOrigin })
  assert.equal(started.status, 200)
  assert.ok(started.data.loginId.startsWith('wb_'))
  const pending = await call({
    method: 'POST', url: postUrl('poll'), body: { loginId: started.data.loginId }, headers: sameOrigin,
  })
  assert.equal(pending.data.done, false)
  readyStates.add(new URL(started.data.authUrl).searchParams.get('state'))
  const finished = await call({
    method: 'POST', url: postUrl('poll'), body: { loginId: started.data.loginId }, headers: sameOrigin,
  })
  assert.equal(finished.data.done, true)
  return finished.data
}

let finished = await loginViaHandler()
assert.equal(finished.account.nickname, '测试账号')
assert.equal(finished.status.accounts.length, 1)
assert.equal(finished.status.activeKey, 'own:cn:uid-1')
assert.ok(existsSync(workBuddyAuthFile(envB)))

finished = await loginViaHandler()
assert.equal(finished.account.nickname, '测试账号2')
assert.equal(finished.status.accounts.length, 2)
assert.equal(finished.status.activeKey, 'own:cn:uid-2')
assert.equal(finished.status.accounts.filter((a) => a.active).length, 1)

res = await call({ method: 'POST', url: postUrl('switch'), body: { key: 'own:cn:uid-1' }, headers: sameOrigin })
assert.equal(res.data.ok, true)
assert.equal(res.data.status.activeKey, 'own:cn:uid-1')

res = await call({ method: 'POST', url: postUrl('remove'), body: { key: 'own:cn:uid-2' }, headers: sameOrigin })
assert.equal(res.data.ok, true)
assert.equal(res.data.status.accounts.length, 1)
assert.equal(res.data.status.activeKey, 'own:cn:uid-1')

res = await call({ method: 'POST', url: postUrl('logout'), body: '{}', headers: sameOrigin })
assert.equal(res.data.ok, true)
assert.equal(res.data.status.loggedIn, false)
assert.equal(res.data.status.accounts.length, 0)

res = await call({ method: 'POST', url: postUrl('toggle'), body: { enabled: false }, headers: sameOrigin })
assert.equal(res.data.status.workbuddyEnabled, false)
res = await call()
assert.equal(res.data.workbuddyEnabled, false)
res = await call({ method: 'POST', url: postUrl('toggle'), body: { enabled: true }, headers: sameOrigin })
assert.equal(res.data.status.workbuddyEnabled, true)

res = await call({ method: 'POST', url: postUrl('sidebar'), body: { enabled: false }, headers: sameOrigin })
assert.equal(res.data.status.sidebarVisible, false)
res = await call()
assert.equal(res.data.sidebarVisible, false)
res = await call({ method: 'POST', url: postUrl('sidebar'), body: { enabled: true }, headers: sameOrigin })
assert.equal(res.data.status.sidebarVisible, true)

rmSync(root, { recursive: true, force: true })
console.log('workbuddy-login: multi-account + toggle + settings login flow ok')
