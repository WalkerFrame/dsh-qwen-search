import assert from 'node:assert/strict'
import { createRouterProvider, routeSearchProviderId, PROVIDER_ID, ROUTER_PROVIDER_ID } from '../index.js'

// Route id → target provider id.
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
assert.deepEqual(await run('qwen-token-plan-cn'), [PROVIDER_ID])
assert.deepEqual(await run('workbuddy'), ['dsh-connect-workbuddy-search'])
assert.deepEqual(await run('deepseek-official'), ['deepseek-official'])
assert.deepEqual(await run('deepseek-account'), ['deepseek-official'])
assert.deepEqual(await run('deepseek-something'), ['deepseek-search-api'])
assert.deepEqual(await run('other-model'), [PROVIDER_ID])
assert.deepEqual(await run(undefined), [PROVIDER_ID])

// Missing or unavailable target provider falls back to Qwen.
providers.delete('dsh-connect-workbuddy-search')
assert.deepEqual(await run('workbuddy'), [PROVIDER_ID])
providers.set('deepseek-official', { id: 'deepseek-official', available: () => false, async search() { throw new Error('should not be called') } })
assert.deepEqual(await run('deepseek-official'), [PROVIDER_ID])

console.log('route: provider routing ok')
