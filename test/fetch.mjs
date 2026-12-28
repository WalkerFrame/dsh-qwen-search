import assert from 'node:assert/strict'
import { apply, cleanExtractorText, extractExtractorOutput, FETCH_PROVIDER_ID } from '../index.js'

// Wrapper cleanup.
assert.equal(
  cleanExtractorText('The useful information in https://x.test for user goal read as follows:  Evidence in page:  HELLO PAGE'),
  'HELLO PAGE',
)
assert.equal(cleanExtractorText('This is the vanilla extracted tool response: BODY TEXT'), 'BODY TEXT')
assert.equal(cleanExtractorText(''), '')

const payload = {
  output: [
    { type: 'reasoning', content: [] },
    { type: 'web_extractor_call', urls: ['https://example.com/'], goal: 'read', status: 'completed', output: 'Evidence in page:\nPage body line 1\nPage body line 2' },
    { type: 'message', content: [{ type: 'output_text', text: 'MODEL_SUMMARY_SHOULD_NOT_BE_USED' }] },
  ],
}
assert.equal(extractExtractorOutput(payload), 'Page body line 1\nPage body line 2')
assert.equal(extractExtractorOutput({ output: [] }), undefined)

let fetchImpl
globalThis.fetch = (...args) => fetchImpl(...args)

let fetchProvider
const ctx = {
  get: () => undefined,
  web: {
    registerSearchProvider() {},
    registerFetchProvider(provider) { fetchProvider = provider },
  },
  logger: { warn() {}, info() {}, error() {} },
}
apply(ctx, { apiKey: 'test-key', baseURL: 'https://qwen.test/v1', model: 'm' })
assert.equal(fetchProvider.id, FETCH_PROVIDER_ID)
assert.equal(fetchProvider.available(), true)

fetchImpl = async (url, init) => {
  assert.match(String(url), /\/responses$/)
  const body = JSON.parse(init.body)
  assert.equal(body.enable_thinking, true)
  assert.deepEqual(body.tools, [{ type: 'web_search' }, { type: 'web_extractor' }])
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}
{
  const result = await fetchProvider.fetch({ url: 'https://example.com/' })
  assert.equal(result.url, 'https://example.com/')
  assert.equal(result.statusCode, 200)
  assert.deepEqual(result.body, { kind: 'text', content: 'Page body line 1\nPage body line 2' })
  assert.equal(result.truncated, false)
}

// Truncation at maxFetchChars.
{
  const ctx2 = { get: () => undefined, web: { registerSearchProvider() {}, registerFetchProvider(provider) {
    fetchProvider = provider
  } } }
  apply(ctx2, { apiKey: 'test-key', baseURL: 'https://qwen.test/v1', model: 'm', maxFetchChars: 10 })
  const result = await fetchProvider.fetch({ url: 'https://example.com/' })
  assert.equal(result.body.content.length, 10)
  assert.equal(result.truncated, true)
}

// Missing web_extractor_call is a clear failure, never the model summary.
{
  fetchImpl = async () => new Response(JSON.stringify({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'ONLY SUMMARY' }] }] }), { status: 200 })
  await assert.rejects(() => fetchProvider.fetch({ url: 'https://example.com/' }), (error) => error.code === 'WEB_FETCH_FAILED')
}

console.log('fetch: web_extractor fetch ok')
