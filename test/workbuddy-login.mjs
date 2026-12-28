import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import {
  startWorkBuddyLogin,
  pollWorkBuddyLoginOnce,
  saveWorkBuddyCredential,
  workBuddyAuthFile,
} from '../workbuddy-login-core.js'
import { createWorkBuddyLoginHandler, workBuddyLoginStatus } from '../index.js'

const root = mkdtempSync(join(tmpdir(), 'dsh-qwen-search-login-'))
const env = { DSH_HOME: root, DSH_WORKBUDDY_VAULT_DIR: join(root, 'no-vault') }
process.env.DSH_HOME = root
process.env.DSH_WORKBUDDY_VAULT_DIR = env.DSH_WORKBUDDY_VAULT_DIR

let tokenReady = false
const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
globalThis.fetch = async (url, init) => {
  const target = String(url)
  if (target.includes('/v2/plugin/auth/state')) {
    assert.equal(init?.method, 'POST')
    return json({ code: 0, data: { state: 'st123', authUrl: 'https://www.codebuddy.cn/login?platform=workbuddy&state=st123' } })
  }
  if (target.includes('/v2/plugin/auth/token')) {
    if (!tokenReady) return json({ code: 0, data: {} })
    return json({
      code: 0,
      data: { accessToken: `tok-${'a'.repeat(40)}`, refreshToken: 'ref-1', expiresIn: 3600, domain: 'www.codebuddy.cn' },
    })
  }
  if (target.includes('/v2/plugin/account')) {
    return json({ code: 0, data: { uid: 'uid-1', nickname: '测试账号', uin: '10001' } })
  }
  throw new Error(`unexpected fetch ${target}`)
}

// 1. Core flow: state → auth URL → poll → credential file.
const session = await startWorkBuddyLogin({ region: 'cn' })
assert.equal(session.state, 'st123')
assert.match(session.authUrl, /login\?platform=workbuddy&state=st123/)
assert.equal((await pollWorkBuddyLoginOnce(session)).done, false)
tokenReady = true
const result = await pollWorkBuddyLoginOnce(session)
assert.equal(result.done, true)
assert.equal(result.credential.nickname, '测试账号')
assert.equal(result.credential.accountId, 'uid-1')
assert.equal(result.credential.region, 'cn')
assert.ok(result.credential.expiresAt > Date.now())
const file = saveWorkBuddyCredential(result.credential, env)
assert.equal(file, workBuddyAuthFile(env))
assert.ok(existsSync(file))
assert.equal(JSON.parse(readFileSync(file, 'utf8')).nickname, '测试账号')
const status = workBuddyLoginStatus(env)
assert.equal(status.loggedIn, true)
assert.equal(status.source, 'plugin')
assert.equal(status.nickname, '测试账号')

// 2. Host route: status → start → poll → status → logout.
function call(handler, { method = 'GET', url = '/plugins/dsh-qwen-search/workbuddy-login', body, headers = {} } = {}) {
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

rmSync(file)
tokenReady = false
const handler = createWorkBuddyLoginHandler(env)
const host = '127.0.0.1:60299'
const sameOrigin = { origin: `http://${host}`, host, 'content-type': 'application/json' }

const initial = await call(handler)
assert.equal(initial.status, 200)
assert.equal(initial.data.loggedIn, false)

const cross = await call(handler, {
  method: 'POST', url: '/plugins/dsh-qwen-search/workbuddy-login?action=start',
  body: { region: 'cn' }, headers: { ...sameOrigin, origin: 'http://evil.example' },
})
assert.equal(cross.status, 403)

const started = await call(handler, {
  method: 'POST', url: '/plugins/dsh-qwen-search/workbuddy-login?action=start',
  body: { region: 'cn' }, headers: sameOrigin,
})
assert.equal(started.status, 200)
assert.ok(started.data.loginId.startsWith('wb_'))
assert.match(started.data.authUrl, /state=st123/)

const pending = await call(handler, {
  method: 'POST', url: '/plugins/dsh-qwen-search/workbuddy-login?action=poll',
  body: { loginId: started.data.loginId }, headers: sameOrigin,
})
assert.equal(pending.data.done, false)

tokenReady = true
const finished = await call(handler, {
  method: 'POST', url: '/plugins/dsh-qwen-search/workbuddy-login?action=poll',
  body: { loginId: started.data.loginId }, headers: sameOrigin,
})
assert.equal(finished.data.done, true)
assert.equal(finished.data.account.nickname, '测试账号')
assert.equal(workBuddyLoginStatus(env).source, 'plugin')

const after = await call(handler)
assert.equal(after.data.loggedIn, true)
assert.equal(after.data.nickname, '测试账号')

const loggedOut = await call(handler, {
  method: 'POST', url: '/plugins/dsh-qwen-search/workbuddy-login?action=logout',
  body: '{}', headers: sameOrigin,
})
assert.equal(loggedOut.data.ok, true)
assert.equal(loggedOut.data.status.loggedIn, false)

console.log('workbuddy-login: settings login flow ok')
