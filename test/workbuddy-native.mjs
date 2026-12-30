import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { queryWorkBuddyNative, createRouterProvider, readWorkBuddyTokens } from '../index.js'

const vault = mkdtempSync(join(tmpdir(), 'dsh-qwen-search-vault-'))
process.env.DSH_HOME = vault
mkdirSync(join(vault, 'cn'), { recursive: true })
writeFileSync(join(vault, 'cn', 'acc1.json'), JSON.stringify({
  accountId: 'acc1',
  auth: { accessToken: 'test-token-0123456789abcdef' },
}))
process.env.DSH_WORKBUDDY_VAULT_DIR = vault

const tokens = readWorkBuddyTokens()
assert.equal(tokens.length, 1)
assert.equal(tokens[0].region, 'cn')
assert.equal(tokens[0].accountId, 'acc1')

let lastCall
globalThis.fetch = async (url, init) => {
  lastCall = { url: String(url), init }
  return new Response(JSON.stringify({
    query: 'hello',
    results: [
      { title: 'T1', url: 'https://a.test/1', snippet: 'S1' },
      { title: 'dup', url: 'https://a.test/1', snippet: 'dup' },
      { title: 'T2', url: 'https://a.test/2', snippet: 'S2', date: '2026-12-28' },
    ],
  }), { status: 200, headers: { 'content-type': 'application/json' } })
}

const result = await queryWorkBuddyNative({ query: 'hello', maxResults: 3 })
assert.equal(lastCall.url, 'https://copilot.tencent.com/agenttool/v1/search')
assert.equal(lastCall.init.headers.Authorization, 'Bearer test-token-0123456789abcdef')
assert.deepEqual(JSON.parse(lastCall.init.body), { query: 'hello', max_results: 3 })
assert.equal(result.sources.length, 2)
assert.deepEqual(result.sources[0], { url: 'https://a.test/1', title: 'T1', snippet: 'S1' })
assert.equal(result.sources[1].publishedAt, '2026-12-28')

// Plugin-owned login file (written by workbuddy-login.mjs) is also read.
mkdirSync(join(vault, 'dsh-qwen-search'), { recursive: true })
writeFileSync(join(vault, 'dsh-qwen-search', 'workbuddy-auth.json'), JSON.stringify({
  region: 'cn', accountId: 'own-acc', accessToken: 'own-login-token-0123456789abcdef',
}))
const withOwn = readWorkBuddyTokens()
assert.equal(withOwn.length, 2)
// The WorkBuddy-plugin vault account stays first; the own login is the fallback.
assert.equal(withOwn[0].accessToken, 'test-token-0123456789abcdef')
assert.equal(withOwn[1].accessToken, 'own-login-token-0123456789abcdef')

// Router: when no WorkBuddy provider is registered, the native bridge is used first.
let qwenCalled = false
const fakeQwen = { id: 'qwen-token-plan', available: () => true, async search() { qwenCalled = true; return { sources: [], truncated: false } } }
const router = createRouterProvider({ web: { searchProviders: new Map() } }, fakeQwen)
const viaRouter = await router.search({ query: 'hello', llmProvider: 'qwen-token-plan-cn' })
assert.equal(viaRouter.sources[0].title, 'T1')
assert.equal(qwenCalled, false)

// Missing vault → clear credential-missing code (router then falls back).
process.env.DSH_WORKBUDDY_VAULT_DIR = join(vault, 'nope')
process.env.DSH_HOME = join(vault, 'nope-home')
await assert.rejects(() => queryWorkBuddyNative({ query: 'hello' }), (e) => e.code === 'WEB_WORKBUDDY_CREDENTIAL_MISSING')

rmSync(vault, { recursive: true, force: true })
console.log('workbuddy-native: vault credential bridge ok')
