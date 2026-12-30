import assert from 'node:assert/strict'
import { apply, extractContent, extractSources, PROVIDER_ID, ROUTER_PROVIDER_ID, FETCH_PROVIDER_ID } from '../index.js'

// A Responses payload with two web searches and one message.
const payload = {
  output: [
    {
      type: 'web_search_call',
      action: {
        type: 'search',
        sources: [
          { type: 'url', url: 'https://github.com/deepseek-ai/deepseek-harness/releases' },
          { type: 'url', url: 'https://example.com/duplicate' },
        ],
      },
    },
    {
      type: 'web_search_call',
      action: {
        sources: [
          { type: 'url', url: 'https://example.com/duplicate' },
          { type: 'url', url: 'https://www.deepseek.com/en/harness/' },
          { type: 'url', url: 'not-a-url' },
        ],
      },
    },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'Latest release is picked from the sources.',
          annotations: [{ type: 'url_citation', url_citation: { url: 'https://docs.example.org/page', title: 'Docs' } }],
        },
      ],
    },
  ],
}

const sources = extractSources(payload)
assert.deepEqual(
  sources.map((s) => s.url),
  [
    'https://github.com/deepseek-ai/deepseek-harness/releases',
    'https://example.com/duplicate',
    'https://www.deepseek.com/en/harness/',
    'https://docs.example.org/page',
  ],
)
assert.equal(sources[3].title, 'Docs')
assert.equal(sources[0].title, undefined)
assert.equal(extractContent(payload), 'Latest release is picked from the sources.')

assert.equal(extractContent({ output: [] }), undefined)
assert.deepEqual(extractSources({ output: [] }), [])

// Applying registers the Qwen provider and the routing provider.
const registered = []
const registeredFetch = []
const ctx = {
  get: () => undefined,
  web: {
    registerSearchProvider: (provider) => { registered.push(provider) },
    registerFetchProvider: (provider) => { registeredFetch.push(provider) },
  },
  logger: { warn() {}, info() {}, error() {} },
}
apply(ctx, { apiKey: 'test-key' })
assert.equal(registered.length, 2, 'expected the Qwen provider and the router provider')
const qwen = registered.find((p) => p.id === PROVIDER_ID)
const router = registered.find((p) => p.id === ROUTER_PROVIDER_ID)
assert.ok(qwen, 'Qwen provider was not registered')
assert.ok(router, 'router provider was not registered')
assert.equal(qwen.id, 'qwen-token-plan')
assert.equal(router.id, 'dsh-qwen-websearch-auto')
assert.equal(typeof qwen.search, 'function')
assert.equal(typeof router.search, 'function')
assert.equal(qwen.available(), true)
assert.equal(router.available(), true)
assert.equal(registeredFetch.length, 1)
assert.equal(registeredFetch[0].id, FETCH_PROVIDER_ID)
assert.equal(registeredFetch[0].id, 'qwen-web-extractor')
assert.equal(typeof registeredFetch[0].fetch, 'function')

console.log('smoke: dsh-qwen-websearch ok')
