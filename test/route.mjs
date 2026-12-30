import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveWorkBuddyAccount } from '../workbuddy-login-core.js'
import {
  createRouterProvider,
  routeSearchProviderId,
  PROVIDER_ID,
  ROUTER_PROVIDER_ID,
  getLastSearchRoute,
  workBuddyLoginStatus,
} from '../index.js'

// No WorkBuddy vault for this unit test: the native bridge must stay inactive here.
process.env.DSH_WORKBUDDY_VAULT_DIR = join(tmpdir(), `dsh-qwen-search-no-vault-${process.pid}`)
process.env.DSH_HOME = join(tmpdir(), `dsh-qwen-search-no-home-${process.pid}`)

// Route id → fallback provider id (used only when WorkBuddy is unavailable).
assert.equal(routeSearchProviderId('qwen-token-plan-cn'), PROVIDER_ID)
assert.equal(routeSearchProviderId('qwen-token-plan'), PROVIDER_ID)
assert.equal(routeSearchProviderId('workbuddy'), 'dsh-connect-workbuddy-search')
assert.equal(routeSearchProviderId('workbuddy-cn'), 'dsh-connect-workbuddy-search')
assert.equal(routeSearchProviderId('deepseek-official'), 'deepseek-official')
assert.equal(routeSearchProviderId('deepseek-account'), 'deepseek-official')
assert.equal(routeSearchProviderId('deepseek-something'), 'deepseek-search-api')
assert.equal(routeSearchProviderId('unknown-provider'), PROVIDER_ID)
assert.equal(routeSearchProviderId(undefined), PROVIDER_ID)

let calls = []
const logs = []
const makeFake = (id) => ({
  id,
  available: () => true,
  async search(request) {
    calls.push(id)
    return { content: id, sources: [], truncated: false }
  },
})
const fakeQwen = makeFake(PROVIDER_ID)
const providers = new Map([
  ['dsh-connect-workbuddy-search', makeFake('dsh-connect-workbuddy-search')],
  ['deepseek-official', makeFake('deepseek-official')],
  ['deepseek-search-api', makeFake('deepseek-search-api')],
])
const ctx = { web: { searchProviders: providers }, logger: { info(line) { logs.push(line) } } }
const router = createRouterProvider(ctx, fakeQwen)
assert.equal(router.id, ROUTER_PROVIDER_ID)

const run = async (llmProvider) => {
  calls = []
  await router.search({ query: 'q', llmProvider })
  return calls
}

// WorkBuddy is the highest priority: every model route uses it while it is registered and available.
for (const route of ['qwen-token-plan-cn', 'deepseek-official', 'deepseek-account', 'deepseek-something', 'other-model', undefined]) {
  assert.deepEqual(await run(route), ['dsh-connect-workbuddy-search'])
}
assert.equal(getLastSearchRoute().kind, 'workbuddy-provider')
assert.equal(getLastSearchRoute().providerId, 'dsh-connect-workbuddy-search')
assert.equal(workBuddyLoginStatus(process.env).lastSearch.providerId, 'dsh-connect-workbuddy-search')
assert.ok(logs.some((line) => line.includes('last search route=workbuddy-provider') && line.includes('dsh-connect-workbuddy-search')))

// WorkBuddy unavailable → fall back by model route.
providers.set('dsh-connect-workbuddy-search', {
  id: 'dsh-connect-workbuddy-search',
  available: () => false,
  async search() { throw new Error('should not be called') },
})
assert.deepEqual(await run('qwen-token-plan-cn'), [PROVIDER_ID])
assert.deepEqual(await run('deepseek-official'), ['deepseek-official'])
assert.deepEqual(await run('deepseek-account'), ['deepseek-official'])
assert.deepEqual(await run('deepseek-something'), ['deepseek-search-api'])
assert.deepEqual(await run('other-model'), [PROVIDER_ID])
assert.deepEqual(await run(undefined), [PROVIDER_ID])
assert.equal(getLastSearchRoute().kind, 'model-route')
assert.equal(getLastSearchRoute().providerId, PROVIDER_ID)

// DSH Go's WorkBuddy plugin registers under a different id and is recognized too.
providers.set('dsh-go-workbuddy-search', makeFake('dsh-go-workbuddy-search'))
for (const route of ['qwen-token-plan-cn', 'deepseek-official', 'other-model']) {
  assert.deepEqual(await run(route), ['dsh-go-workbuddy-search'])
}
assert.equal(getLastSearchRoute().kind, 'workbuddy-provider')
assert.equal(getLastSearchRoute().providerId, 'dsh-go-workbuddy-search')
providers.delete('dsh-go-workbuddy-search')
// Any other registered provider id containing workbuddy + search is recognized.
providers.set('dsh-future-workbuddy-search', makeFake('dsh-future-workbuddy-search'))
assert.deepEqual(await run('other-model'), ['dsh-future-workbuddy-search'])
assert.equal(getLastSearchRoute().providerId, 'dsh-future-workbuddy-search')
providers.delete('dsh-future-workbuddy-search')

// WorkBuddy missing and the routed provider unavailable → Qwen.
providers.delete('dsh-connect-workbuddy-search')
assert.deepEqual(await run('qwen-token-plan-cn'), [PROVIDER_ID])
providers.set('deepseek-official', {
  id: 'deepseek-official',
  available: () => false,
  async search() { throw new Error('should not be called') },
})
assert.deepEqual(await run('deepseek-official'), [PROVIDER_ID])
assert.equal(getLastSearchRoute().kind, 'qwen-fallback')

// Registered WorkBuddy provider first; if unavailable, use the read-only
// WorkBuddy-plugin account before this plugin's own saved account.
const mixedHome = mkdtempSync(join(tmpdir(), 'dsh-qwen-search-route-'))
const previousHome = process.env.DSH_HOME
const previousVault = process.env.DSH_WORKBUDDY_VAULT_DIR
process.env.DSH_HOME = mixedHome
process.env.DSH_WORKBUDDY_VAULT_DIR = join(mixedHome, 'vault')
saveWorkBuddyAccount({
  version: 1, region: 'cn', base: 'https://www.codebuddy.cn', accountId: 'own-route', nickname: 'Own',
  accessToken: `tok-own-${'a'.repeat(40)}`, refreshToken: 'r', expiresAt: Date.now() + 3600000, savedAt: Date.now(),
}, process.env)
writeFileSync(join(mixedHome, '.workbuddy-auth.cn.json'), JSON.stringify({
  version: 1, accountId: 'go-route', owner: 'plugin',
  auth: { accessToken: `tok-readonly-${'b'.repeat(40)}`, expiresAt: Math.floor(Date.now() / 1000) + 3600 },
  account: { uid: 'go-route', nickname: 'ReadOnly' },
}))
const fetchedAuth = []
globalThis.fetch = async (url, init) => {
  const target = String(url)
  if (target.includes('/agenttool/v1/search')) {
    fetchedAuth.push(String(init?.headers?.Authorization || ''))
    return new Response(JSON.stringify({ results: [{ url: 'https://example.com', title: 'Example' }] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })
  }
  throw new Error(`unexpected fetch ${target}`)
}
const makeWorkBuddyProvider = (ok) => ({
  id: 'dsh-go-workbuddy-search',
  available: () => ok,
  async search() { calls.push('workbuddy-provider'); return { sources: [], truncated: false } },
})
providers.set('dsh-go-workbuddy-search', makeWorkBuddyProvider(true))
calls = []
await router.search({ query: 'q', llmProvider: 'qwen-token-plan-cn' })
assert.deepEqual(calls, ['workbuddy-provider'])
assert.equal(fetchedAuth.length, 0)
assert.equal(getLastSearchRoute().kind, 'workbuddy-provider')
assert.equal(getLastSearchRoute().providerId, 'dsh-go-workbuddy-search')
providers.set('dsh-go-workbuddy-search', makeWorkBuddyProvider(false))
calls = []
const mixedResult = await router.search({ query: 'q', llmProvider: 'qwen-token-plan-cn' })
assert.equal(calls.length, 0)
assert.equal(mixedResult.sources[0].url, 'https://example.com')
assert.equal(fetchedAuth.length, 1)
assert.match(fetchedAuth[0], /^Bearer tok-readonly-/)
assert.equal(getLastSearchRoute().kind, 'workbuddy-native')
rmSync(mixedHome, { recursive: true, force: true })
process.env.DSH_HOME = previousHome
process.env.DSH_WORKBUDDY_VAULT_DIR = previousVault

console.log('route: WorkBuddy-first routing ok')
