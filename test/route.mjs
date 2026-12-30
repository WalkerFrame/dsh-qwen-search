import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRouterProvider, routeSearchProviderId, PROVIDER_ID, ROUTER_PROVIDER_ID } from '../index.js'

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
const ctx = { web: { searchProviders: providers } }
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

// WorkBuddy missing and the routed provider unavailable → Qwen.
providers.delete('dsh-connect-workbuddy-search')
assert.deepEqual(await run('qwen-token-plan-cn'), [PROVIDER_ID])
providers.set('deepseek-official', {
  id: 'deepseek-official',
  available: () => false,
  async search() { throw new Error('should not be called') },
})
assert.deepEqual(await run('deepseek-official'), [PROVIDER_ID])

console.log('route: WorkBuddy-first routing ok')
