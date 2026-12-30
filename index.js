/**
 * `dsh-qwen-websearch`
 *
 * A DeepSeek Harness `WebSearchProvider` backed by Qwen Token Plan's native web
 * search (Responses API + built-in `web_search` tool). Retrieval and
 * summarization run on prepaid Token Plan credits, with no DeepSeek per-search
 * fee, and the search call's own sources become the tool's citations.
 *
 * Plain JavaScript, no runtime imports, so it loads in any DSH profile.
 * When Qwen reports quota exhaustion, this local build falls back to another
 * registered DSH search provider (by default the official DeepSeek Search API).
 * Provider structure derived from umicorn07/dsh-web-search-qwen (MIT); the free
 * DuckDuckGo scrape was replaced with Qwen's native search because DuckDuckGo
 * now answers server-side scrapes with a bot-challenge page.
 */

import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  startWorkBuddyLogin,
  pollWorkBuddyLoginOnce,
  saveWorkBuddyCredential,
  listWorkBuddyAccounts,
  selectWorkBuddyAccount,
  removeWorkBuddyAccount,
  logoutWorkBuddyAccount,
  workBuddySearchEnabled,
  setWorkBuddySearchEnabled,
  workBuddySidebarVisible,
  setWorkBuddySidebarVisible,
  WORKBUDDY_LOGIN_TIMEOUT_MS,
} from './workbuddy-login-core.js'
import {
  DSHGO_PANEL_ID,
  WORKBUDDY_SEARCH_IDS,
  createDshGoNativePanel,
  ensureOwnRouterSelected,
  isWorkBuddySearchProviderId,
} from './dshgo-native.js'

export const name = 'web-search-qwen'

/** Required service injected from the DSH runtime. */
export const inject = ['web']

/** Stable provider id registered in `ctx.web`. */
export const PROVIDER_ID = 'qwen-token-plan'

/** Router provider id: dispatches per model route (request.llmProvider). */
export const ROUTER_PROVIDER_ID = 'dsh-qwen-websearch-auto'
export const FETCH_PROVIDER_ID = 'qwen-web-extractor'
const WORKBUDDY_SEARCH_ID = WORKBUDDY_SEARCH_IDS[0]
const WORKBUDDY_SEARCH_BASE = 'https://copilot.tencent.com'
const WORKBUDDY_LOGIN_ROUTE = '/plugins/dsh-qwen-search/workbuddy-login'
const OFFICIAL_SEARCH_ID = 'deepseek-official'
const SEARCH_API_ID = 'deepseek-search-api'

let lastSearchRoute = null
let routerRestoreDebug = {}

function writeRouterRestoreDebug(patch) {
  try {
    routerRestoreDebug = { ...routerRestoreDebug, ...patch, updatedAt: new Date().toISOString() }
    const home = process.env.DSH_HOME || join(process.env.USERPROFILE || '', '.dsh')
    writeFileSync(join(home, 'dsh-qwen-search', 'router-restore-debug.json'), JSON.stringify(routerRestoreDebug, null, 2))
  } catch {}
}

/** The most recent successful search route chosen by the router (diagnostics). */
export function getLastSearchRoute() {
  return lastSearchRoute ? { ...lastSearchRoute } : null
}

function recordSearchRoute(ctx, route) {
  const entry = { at: Date.now(), ...route }
  lastSearchRoute = entry
  const suffix = entry.providerId ? ` provider=${entry.providerId}` : ''
  const line = `[dsh-qwen-search] last search route=${entry.kind}${suffix}`
  try {
    if (typeof ctx?.logger?.info === 'function') ctx.logger.info(line)
    else if (typeof ctx?.logger?.warn === 'function') ctx.logger.warn(line)
  } catch {}
  return entry
}

const DEFAULT_API_KEY_ENV = 'QWEN_TOKEN_PLAN_API_KEY'
const DEFAULT_BASE_URL = 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1'
const DEFAULT_MODEL = 'qwen3.8-flash'
const DEFAULT_SYSTEM_PROMPT = 'Search the live web to answer the query. Be concise and accurate.'
// Hard client-side ceiling below the tool's timeout budget, so a hung gateway
// fails with a clear error instead of stalling the tool call.
const REQUEST_TIMEOUT_MS = 110_000
const DEFAULT_FALLBACK_PROVIDER = SEARCH_API_ID

// Only quota/balance wording triggers the paid fallback. Authentication,
// permission, ordinary rate-limit and transport errors are not quota errors.
const QUOTA_PATTERN = new RegExp([
  'insufficient[\\s_-]*(?:quota|credits?|balance)',
  '(?:quota|credits?|balance)[^\\n]{0,80}(?:exceeded|exhausted|used up|depleted|insufficient|not enough|run out)',
  '(?:exceeded|exhausted|reached|out of|not enough)[^\\n]{0,40}(?:quota|credits?)',
  '余额不足',
  '额度不足',
  '额度(?:已)?(?:用完|用尽|耗尽)',
  '配额(?:已)?(?:用完|用尽|耗尽)',
  '超出(?:套餐|账户|可用)?额度',
  '额度超限',
  'credits?\\s*(?:已)?\\s*(?:不足|用完|用尽|耗尽)',
].join('|'), 'i')

function optionsOf(config) {
  return {
    apiKey: config?.apiKey,
    apiKeyEnv: config?.apiKeyEnv ?? DEFAULT_API_KEY_ENV,
    baseURL: config?.baseURL ?? DEFAULT_BASE_URL,
    model: config?.model ?? DEFAULT_MODEL,
    systemPrompt: config?.systemPrompt,
    // Thinking at low effort keeps searches fast; disabling thinking entirely
    // makes the gateway hang on search queries, so `off` is not offered.
    effort: config?.effort ?? 'low',
    maxToolCalls: config?.maxToolCalls ?? 2,
    maxFetchChars: Number.isFinite(config?.maxFetchChars) && config.maxFetchChars > 0
      ? Math.trunc(config.maxFetchChars)
      : 30000,
    enrichTitles: config?.enrichTitles !== false,
    fallbackProvider: config?.fallbackProvider === false || config?.fallbackProvider === null
      ? ''
      : config?.fallbackProvider === undefined
        ? DEFAULT_FALLBACK_PROVIDER
        : String(config.fallbackProvider).trim(),
  }
}

export function isQuotaExhausted(error) {
  if (!error) return false
  if (error.status === 402) return true
  return QUOTA_PATTERN.test(`${String(error.detail ?? '')} ${String(error.message ?? '')}`)
}

async function resolveKey(ctx, options) {
  if (typeof options.apiKey === 'string' && options.apiKey.length > 0) {
    return { value: options.apiKey, ref: 'apiKey' }
  }

  const refs = [...new Set([
    options.apiKeyEnv,
    'QWEN_TOKEN_PLAN_API_KEY',
    'QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY',
  ])]

  const credentials = (() => {
    try {
      return ctx.get?.('credentials')
    } catch {
      return undefined
    }
  })()

  for (const ref of refs) {
    if (credentials?.resolve) {
      try {
        const resolved = await credentials.resolve(ref)
        if (resolved?.value) return { value: resolved.value, ref }
      } catch {
        // Credential store unavailable for this reference; try the environment.
      }
    }
    if (process.env[ref]) return { value: process.env[ref], ref }
  }

  if (process.env.DASHSCOPE_API_KEY) {
    return { value: process.env.DASHSCOPE_API_KEY, ref: 'DASHSCOPE_API_KEY' }
  }
  return undefined
}

/**
 * Pull the answer text and citations out of a Responses API payload.
 * Web search results arrive as `web_search_call` items whose `action.sources`
 * list the URLs the search used; inline URL citations also count.
 */
export function extractSources(data) {
  const found = []
  const push = (url, title) => {
    if (typeof url !== 'string' || !url.startsWith('http')) return
    found.push(title ? { url, title } : { url })
  }

  for (const item of data?.output ?? []) {
    if (item?.type === 'web_search_call') {
      for (const source of item.action?.sources ?? []) push(source?.url, source?.title)
    }
    if (item?.type === 'message') {
      for (const part of item.content ?? []) {
        for (const annotation of part?.annotations ?? []) {
          const citation = annotation?.url_citation ?? annotation
          push(citation?.url, citation?.title)
        }
      }
    }
  }

  const seen = new Set()
  return found.filter((source) => (seen.has(source.url) ? false : (seen.add(source.url), true)))
}

/** Concatenate the assistant message text from a Responses API payload. */
export function extractContent(data) {
  const parts = []
  for (const item of data?.output ?? []) {
    if (item?.type !== 'message') continue
    for (const part of item.content ?? []) {
      if (part?.type === 'output_text' && typeof part.text === 'string' && part.text.length > 0) {
        parts.push(part.text)
      }
    }
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined
}

const TITLE_TIMEOUT_MS = 4000
const TITLE_CONCURRENCY = 4

function decodeHtmlEntities(text) {
  return String(text)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try { return String.fromCodePoint(parseInt(hex, 16)) } catch { return '' }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try { return String.fromCodePoint(Number(dec)) } catch { return '' }
    })
}

async function fetchPageTitle(url, signal) {
  try {
    const timeout = AbortSignal.timeout(TITLE_TIMEOUT_MS)
    const requestSignal = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36' },
      signal: requestSignal,
    })
    if (!response.ok) return ''
    const contentType = response.headers.get('content-type') || ''
    if (contentType && !/text\/html/i.test(contentType)) return ''
    const body = await response.text()
    const match = body.match(/<title[^>]*>([\s\S]{0,500}?)<\/title>/i)
    if (!match) return ''
    return decodeHtmlEntities(match[1].replace(/\s+/g, ' ').trim()).slice(0, 120) || ''
  } catch {
    return ''
  }
}

/**
 * Best-effort page titles for Qwen web_search sources. Qwen's source list carries
 * URLs only; without this, DSH would display the bare hostname as each title.
 * Never throws and never blocks the search on a slow page.
 */
export async function enrichSourceTitles(sources, limit, signal) {
  const max = Number.isFinite(limit) && limit > 0 ? Math.min(Math.trunc(limit), 12) : 10
  const pending = sources.slice(0, max).filter((source) => !source.title)
  for (let i = 0; i < pending.length; i += TITLE_CONCURRENCY) {
    await Promise.allSettled(pending.slice(i, i + TITLE_CONCURRENCY).map(async (source) => {
      const title = await fetchPageTitle(source.url, signal)
      if (title) source.title = title
    }))
  }
  return sources
}

/** Strip the web_extractor wrapper text so the page body starts at the evidence. */
export function cleanExtractorText(text) {
  let t = String(text ?? '').trim()
  if (!t) return ''
  t = t.replace(/^This is the vanilla extracted tool response:\s*/i, '')
  const marker = t.search(/Evidence in page:/i)
  if (marker >= 0) {
    t = t.slice(marker + 'Evidence in page:'.length).trim()
  } else {
    const match = t.match(/^The useful information in[\s\S]{0,300}?as follows:\s*/i)
    if (match) t = t.slice(match[0].length).trim()
  }
  return t
}

/** Collect the page body from every web_extractor_call in a Responses payload. */
export function extractExtractorOutput(data) {
  const parts = []
  for (const item of data?.output ?? []) {
    if (item?.type !== 'web_extractor_call') continue
    if (typeof item.output !== 'string') continue
    const cleaned = cleanExtractorText(item.output)
    if (cleaned) parts.push(cleaned)
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined
}

async function queryQwen(ctx, options, request, signal) {
  const key = await resolveKey(ctx, options)
  if (!key) {
    const error = new Error(
      `Qwen web search needs a Token Plan API key. Store one under "${options.apiKeyEnv}" in Settings → Models, or export it.`,
    )
    error.code = 'WEB_PROVIDER_CREDENTIAL_MISSING'
    throw error
  }

  const endpoint = `${options.baseURL.replace(/\/+$/, '')}/responses`
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const requestSignal = signal !== undefined ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${key.value}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: options.model,
        instructions: options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
        input: request.query,
        tools: [{ type: 'web_search' }],
        reasoning_effort: options.effort,
        max_tool_calls: options.maxToolCalls,
      }),
      signal: requestSignal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    const timedOut = timeoutSignal.aborted
    const wrapped = new Error(
      timedOut
        ? `Qwen web search timed out after ${REQUEST_TIMEOUT_MS / 1000}s; retry or simplify the query.`
        : `Qwen web search request failed: ${String(error?.message ?? error)}`,
    )
    wrapped.code = timedOut ? 'WEB_SEARCH_TIMEOUT' : 'WEB_SEARCH_FAILED'
    throw wrapped
  }

  const text = await response.text()
  if (!response.ok) {
    const error = new Error(`Qwen web search failed (HTTP ${response.status}): ${text.slice(0, 300)}`)
    error.code = 'WEB_SEARCH_FAILED'
    error.status = response.status
    error.detail = text
    throw error
  }

  let data
  try {
    data = JSON.parse(text)
  } catch {
    const error = new Error('Qwen web search returned a non-JSON body.')
    error.code = 'WEB_SEARCH_FAILED'
    throw error
  }
  if (data?.error) {
    const error = new Error(`Qwen web search failed: ${data.error.message ?? JSON.stringify(data.error).slice(0, 300)}`)
    error.code = 'WEB_SEARCH_FAILED'
    error.status = response.status
    error.detail = JSON.stringify(data.error)
    throw error
  }

  const sources = extractSources(data)
  if (options.enrichTitles) {
    await enrichSourceTitles(sources, request?.maxResults, signal)
  }
  // Structured results only: the model's answer text is intentionally dropped.
  return { sources, truncated: false }
}

async function fetchQwenPage(ctx, options, url, signal) {
  const key = await resolveKey(ctx, options)
  if (!key) {
    const error = new Error(
      `Qwen web fetch needs a Token Plan API key. Store one under "${options.apiKeyEnv}" in Settings → Models, or export it.`,
    )
    error.code = 'WEB_PROVIDER_CREDENTIAL_MISSING'
    throw error
  }

  const endpoint = `${options.baseURL.replace(/\/+$/, '')}/responses`
  const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  const requestSignal = signal !== undefined ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${key.value}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: options.model,
        input: `访问这个 URL 并提取页面正文：${url}\n只返回页面本身的文字内容，不要总结、不要改写。`,
        tools: [{ type: 'web_search' }, { type: 'web_extractor' }],
        enable_thinking: true,
        reasoning_effort: options.effort,
      }),
      signal: requestSignal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    const timedOut = timeoutSignal.aborted
    const wrapped = new Error(
      timedOut
        ? `Qwen web fetch timed out after ${REQUEST_TIMEOUT_MS / 1000}s for ${url}.`
        : `Qwen web fetch request failed: ${String(error?.message ?? error)}`,
    )
    wrapped.code = timedOut ? 'WEB_FETCH_TIMEOUT' : 'WEB_FETCH_FAILED'
    throw wrapped
  }

  const text = await response.text()
  if (!response.ok) {
    const error = new Error(`Qwen web fetch failed (HTTP ${response.status}) for ${url}: ${text.slice(0, 300)}`)
    error.code = 'WEB_FETCH_FAILED'
    error.status = response.status
    error.detail = text
    throw error
  }

  let data
  try {
    data = JSON.parse(text)
  } catch {
    const error = new Error('Qwen web fetch returned a non-JSON body.')
    error.code = 'WEB_FETCH_FAILED'
    throw error
  }
  if (data?.error) {
    const error = new Error(`Qwen web fetch failed: ${data.error.message ?? JSON.stringify(data.error).slice(0, 300)}`)
    error.code = 'WEB_FETCH_FAILED'
    error.status = response.status
    error.detail = JSON.stringify(data.error)
    throw error
  }

  const extracted = extractExtractorOutput(data)
  if (!extracted) {
    const error = new Error(`Qwen web_extractor returned no page content for ${url}.`)
    error.code = 'WEB_FETCH_FAILED'
    throw error
  }
  const truncated = options.maxFetchChars > 0 && extracted.length > options.maxFetchChars
  const content = truncated ? extracted.slice(0, options.maxFetchChars) : extracted
  return {
    url,
    statusCode: 200,
    body: { kind: 'text', content },
    truncated,
  }
}

function fetchProviderFor(ctx, config) {
  const options = optionsOf(config)
  return {
    id: FETCH_PROVIDER_ID,
    title: 'Qwen Token Plan 网页抓取',
    description: {
      zh: '用千问 web_extractor 抓取指定 URL 的页面正文（消耗 Token Plan Credits）。',
      en: 'Fetch page content of a URL through Qwen web_extractor (Token Plan credits).',
    },
    available() {
      return URL.canParse(options.baseURL) && options.model.length > 0
    },
    async fetch(request, signal) {
      return await fetchQwenPage(ctx, options, String(request?.url ?? ''), signal)
    },
  }
}

async function searchFallback(ctx, fallbackId, request, signal, primaryError) {
  if (fallbackId === PROVIDER_ID) {
    const error = new Error('Qwen web search fallback must be a different search provider.')
    error.code = 'WEB_FALLBACK_UNAVAILABLE'
    throw error
  }

  let fallback
  try {
    // DSH's WebRuntime keeps its registered providers in this map. Calling
    // the official provider directly reuses its credential, billing and
    // routing rules instead of duplicating them here.
    fallback = ctx?.web?.searchProviders?.get?.(fallbackId)
  } catch {
    fallback = undefined
  }
  if (!fallback || typeof fallback.search !== 'function') {
    const error = new Error(`Qwen web search quota exhausted, but fallback search provider "${fallbackId}" is not registered.`)
    error.code = 'WEB_FALLBACK_UNAVAILABLE'
    error.cause = primaryError
    throw error
  }

  try {
    ctx.logger?.warn?.(
      `[dsh-qwen-websearch] Qwen quota exhausted; falling back to "${fallbackId}": ${String(primaryError?.message ?? primaryError).slice(0, 300)}`,
    )
  } catch {
    // Logging must never prevent the fallback itself.
  }
  return await fallback.search(request, signal)
}

function providerFor(ctx, config) {
  const options = optionsOf(config)

  return {
    id: PROVIDER_ID,
    title: 'Qwen Token Plan',
    description: 'Native Qwen web search on Token Plan credits, with automatic fallback to DeepSeek official search when quota is exhausted.',
    available() {
      return URL.canParse(options.baseURL) && options.model.length > 0
    },
    async search(request, signal) {
      try {
        return await queryQwen(ctx, options, request, signal)
      } catch (error) {
        if (signal?.aborted || !options.fallbackProvider || !isQuotaExhausted(error)) throw error
        return await searchFallback(ctx, options.fallbackProvider, request, signal, error)
      }
    },
  }
}

/** Pick the search provider id for a model route id (request.llmProvider). */
export function routeSearchProviderId(llmProvider) {
  const id = String(llmProvider ?? '').trim().toLowerCase()
  if (id.startsWith('qwen-token-plan')) return PROVIDER_ID
  if (id.includes('workbuddy')) return WORKBUDDY_SEARCH_ID
  if (id.startsWith('deepseek-official') || id.startsWith('deepseek-account')) return OFFICIAL_SEARCH_ID
  if (id.startsWith('deepseek')) return SEARCH_API_ID
  return PROVIDER_ID
}

function lookupSearchProvider(ctx, id) {
  try {
    const provider = ctx?.web?.searchProviders?.get?.(id)
    if (provider && typeof provider.search === 'function') return provider
  } catch {
    // The registry map is internal; fall through to the default provider.
  }
  return undefined
}

/**
 * Read WorkBuddy access tokens in the order the router should try them: the
 * active account first (a WorkBuddy-plugin account whenever one exists), then
 * the rest of the accounts as fallbacks.
 */
export function readWorkBuddyTokens(env = process.env) {
  return listWorkBuddyAccounts(env)
    .slice()
    .sort((a, b) => Number(b.active) - Number(a.active))
    .map((account) => ({
      region: account.region,
      accessToken: account.credential.accessToken,
      accountId: account.accountId,
      key: account.key,
      source: account.source,
    }))
}

/**
 * Native WorkBuddy search bridge: the same agenttool endpoint the
 * dsh-connect-workbuddy provider calls, using the access token found in its
 * vault. Lets the router use WorkBuddy search on hosts where that plugin is
 * not installed (only the vault credential needs to be present).
 */
export async function queryWorkBuddyNative(request, signal) {
  const query = String(request?.query ?? '').trim()
  if (!query) {
    const error = new Error('query must not be empty')
    error.code = 'WEB_SEARCH_BAD_QUERY'
    throw error
  }
  const tokens = readWorkBuddyTokens()
  if (tokens.length === 0) {
    const error = new Error('No WorkBuddy credential found in the WorkBuddy vault; sign in to WorkBuddy (or copy the vault file) to enable WorkBuddy search.')
    error.code = 'WEB_WORKBUDDY_CREDENTIAL_MISSING'
    throw error
  }
  let lastError
  for (const entry of tokens) {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const requestSignal = signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout
    let response
    try {
      response = await fetch(`${WORKBUDDY_SEARCH_BASE}/agenttool/v1/search`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${entry.accessToken}`,
          Accept: 'application/json',
        },
        body: JSON.stringify({
          query,
          ...(Number.isFinite(request?.maxResults) && request.maxResults > 0 ? { max_results: request.maxResults } : {}),
        }),
        signal: requestSignal,
      })
    } catch (error) {
      lastError = error
      continue
    }
    const text = await response.text()
    if (!response.ok) {
      lastError = new Error(`WorkBuddy search failed (HTTP ${response.status}): ${text.slice(0, 200)}`)
      lastError.status = response.status
      continue
    }
    let data
    try {
      data = JSON.parse(text)
    } catch {
      lastError = new Error('WorkBuddy search returned a non-JSON body.')
      continue
    }
    const raw = Array.isArray(data?.results) ? data.results : (Array.isArray(data?.data?.results) ? data.data.results : null)
    if (!raw) {
      lastError = new Error('WorkBuddy search returned no results array.')
      continue
    }
    const seen = new Set()
    const sources = []
    for (const item of raw) {
      const url = typeof item?.url === 'string' ? item.url.trim() : ''
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
      seen.add(url)
      const source = { url }
      if (typeof item.title === 'string' && item.title.trim()) source.title = item.title.trim()
      if (typeof item.snippet === 'string' && item.snippet.trim()) source.snippet = item.snippet.trim()
      if (typeof item.date === 'string' && item.date.trim()) source.publishedAt = item.date.trim()
      sources.push(source)
    }
    return { sources, truncated: false }
  }
  if (signal?.aborted) throw lastError ?? new Error('WorkBuddy search aborted')
  const error = lastError instanceof Error ? lastError : new Error('WorkBuddy search failed')
  if (!error.code) error.code = 'WEB_SEARCH_FAILED'
  throw error
}

/** Router provider: WorkBuddy search first when registered and available; otherwise dispatch by model route. */
export function createRouterProvider(ctx, qwenProvider) {
  const router = {
    id: ROUTER_PROVIDER_ID,
    title: '联网搜索（WorkBuddy 优先）',
    description: {
      zh: '默认优先使用 WorkBuddy 搜索：已注册的 WorkBuddy 搜索提供方最先，其次是其他 WorkBuddy 插件保存的只读账号，本插件自己登录的账号作为后备；可在设置 → WorkBuddy 登录里关闭。WorkBuddy 不可用时按当前模型路由回退：千问 Token Plan → 千问，DeepSeek → DeepSeek 官方搜索，其他 → 千问。',
      en: 'Prefers WorkBuddy search: a registered WorkBuddy search provider first, then read-only accounts saved by WorkBuddy plugins, with accounts signed in through this plugin as fallback; turn it off in Settings → WorkBuddy sign-in. Otherwise falls back by model route: Qwen Token Plan → Qwen, DeepSeek → DeepSeek official search, others → Qwen.',
    },
    available() {
      return qwenProvider.available()
    },
    async search(request, signal) {
      const isUsable = (provider) => provider !== undefined
        && provider !== router
        && (typeof provider.available !== 'function' || provider.available())
      // Highest priority when enabled: WorkBuddy search, independent of the model route.
      if (workBuddySearchEnabled()) {
        // 1. Prefer a WorkBuddy plugin's registered search provider. Desktop
        // uses dsh-connect-workbuddy-search; DSH Go registers
        // dsh-go-workbuddy-search. Also recognize any other registered id
        // containing both "workbuddy" and "search".
        const findWorkBuddyProvider = () => {
          for (const id of WORKBUDDY_SEARCH_IDS) {
            const provider = lookupSearchProvider(ctx, id)
            if (isUsable(provider)) return { provider, id: String(provider.id || id) }
          }
          try {
            const registry = ctx?.web?.searchProviders
            if (registry && typeof registry.keys === 'function') {
              for (const id of registry.keys()) {
                if (typeof id !== 'string' || WORKBUDDY_SEARCH_IDS.includes(id)) continue
                if (!isWorkBuddySearchProviderId(id)) continue
                const provider = lookupSearchProvider(ctx, id)
                if (isUsable(provider)) return { provider, id: String(provider.id || id) }
              }
            }
          } catch {}
          return undefined
        }
        const workbuddy = findWorkBuddyProvider()
        if (workbuddy) {
          try {
            const result = await workbuddy.provider.search(request, signal)
            recordSearchRoute(ctx, { kind: 'workbuddy-provider', providerId: workbuddy.id })
            return result
          } catch (error) {
            try {
              ctx?.logger?.warn?.(`[dsh-qwen-search] WorkBuddy provider search unavailable: ${String(error?.message ?? error).slice(0, 200)}`)
            } catch {}
          }
        }
        // 2. Otherwise use any WorkBuddy login state (accounts saved by a
        // WorkBuddy plugin are preferred; this plugin's own accounts are the
        // fallback), then fall back by model route.
        let hasAccounts = false
        try { hasAccounts = listWorkBuddyAccounts().length > 0 } catch {}
        if (hasAccounts) {
          try {
            const result = await queryWorkBuddyNative(request, signal)
            recordSearchRoute(ctx, { kind: 'workbuddy-native' })
            return result
          } catch (error) {
            try {
              ctx?.logger?.warn?.(`[dsh-qwen-search] WorkBuddy native search unavailable: ${String(error?.message ?? error).slice(0, 200)}`)
            } catch {}
          }
        }
      }
      const wanted = routeSearchProviderId(request?.llmProvider)
      const provider = wanted === ROUTER_PROVIDER_ID
        ? undefined
        : wanted === PROVIDER_ID
          ? qwenProvider
          : lookupSearchProvider(ctx, wanted)
      if (isUsable(provider)) {
        const result = await provider.search(request, signal)
        const providerId = String(provider.id || (provider === qwenProvider ? PROVIDER_ID : wanted || 'unknown'))
        recordSearchRoute(ctx, { kind: 'model-route', providerId })
        return result
      }
      const result = await qwenProvider.search(request, signal)
      recordSearchRoute(ctx, { kind: 'qwen-fallback', providerId: PROVIDER_ID })
      return result
    },
  }
  return router
}

/**
 * Current WorkBuddy account state as seen by the router: every plugin-owned
 * account plus the read-only dsh-connect-workbuddy vault, the active account,
 * and the WorkBuddy master switch.
 */
export function workBuddyLoginStatus(env = process.env) {
  const accounts = listWorkBuddyAccounts(env)
  const active = accounts.find((a) => a.active)
  return {
    loggedIn: accounts.length > 0,
    workbuddyEnabled: workBuddySearchEnabled(env),
    sidebarVisible: workBuddySidebarVisible(env),
    lastSearch: getLastSearchRoute(),
    activeKey: active ? active.key : null,
    source: active ? active.source : null,
    region: active?.region ?? 'cn',
    accountId: active?.accountId ?? '',
    nickname: active?.nickname ?? '',
    expiresAt: active?.expiresAt ?? 0,
    accounts: accounts.map((a) => ({
      key: a.key,
      source: a.source,
      region: a.region,
      accountId: a.accountId,
      nickname: a.nickname,
      expiresAt: a.expiresAt,
      active: a.active,
      canLogout: a.source === 'plugin',
    })),
  }
}

function sendJson(res, status, body) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

function readRequestJson(req, limitBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limitBytes) {
        const error = new Error('request body too large')
        error.statusCode = 413
        reject(error)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (size === 0) return resolve({})
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        resolve(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {})
      } catch {
        const error = new Error('invalid JSON body')
        error.statusCode = 400
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function isSameOriginRequest(req) {
  const origin = req.headers?.origin
  if (!origin) return true
  let originHost
  try {
    originHost = new URL(origin).host.toLowerCase()
  } catch {
    return false
  }
  const candidates = [req.headers?.host, req.headers?.['x-forwarded-host']]
    .flatMap((value) => String(value ?? '').split(','))
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)
  return candidates.includes(originHost)
}

/**
 * Host handler behind the settings UI.
 *   GET  ?             -> login status
 *   POST ?action=start  -> { loginId, authUrl, expiresAt }
 *   POST ?action=poll   -> { done:false } | { done:true, account, status } | { done:true, error }
 *   POST ?action=switch -> make an account key active
 *   POST ?action=remove -> delete one plugin-owned account
 *   POST ?action=logout -> sign out the active plugin-owned account
 *   POST ?action=toggle -> enable/disable WorkBuddy search
 */
export function createWorkBuddyLoginHandler(env = process.env) {
  const sessions = new Map()
  return async function handleWorkBuddyLoginRequest(req, res) {
    try {
      const parsedUrl = new URL(req.url || '/', 'http://localhost')
      const action = parsedUrl.searchParams.get('action') || ''
      if (req.method === 'GET') return sendJson(res, 200, workBuddyLoginStatus(env))
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
      if (!isSameOriginRequest(req)) return sendJson(res, 403, { error: 'cross-origin request rejected' })
      let body = {}
      if (String(req.headers?.['content-type'] || '').toLowerCase().includes('application/json')) {
        body = await readRequestJson(req)
      }
      if (action === 'start') {
        const region = body.region === 'global' ? 'global' : 'cn'
        const base = typeof body.base === 'string' ? body.base : ''
        const session = await startWorkBuddyLogin({ region, base })
        const now = Date.now()
        for (const [id, entry] of sessions) if (entry.expiresAt <= now) sessions.delete(id)
        const loginId = `wb_${randomUUID().replaceAll('-', '')}`
        const expiresAt = now + WORKBUDDY_LOGIN_TIMEOUT_MS
        sessions.set(loginId, { ...session, expiresAt })
        return sendJson(res, 200, { loginId, authUrl: session.authUrl, region: session.region, expiresAt })
      }
      if (action === 'poll') {
        const loginId = String(body.loginId || '')
        const session = sessions.get(loginId)
        if (!session) return sendJson(res, 200, { done: true, error: '登录会话已失效，请重新开始。' })
        if (session.expiresAt <= Date.now()) {
          sessions.delete(loginId)
          return sendJson(res, 200, { done: true, error: '登录超时，请重新开始。' })
        }
        let result
        try {
          result = await pollWorkBuddyLoginOnce(session)
        } catch {
          return sendJson(res, 200, { done: false })
        }
        if (!result.done) return sendJson(res, 200, { done: false })
        sessions.delete(loginId)
        const credential = result.credential
        saveWorkBuddyCredential(credential, env)
        const status = workBuddyLoginStatus(env)
        return sendJson(res, 200, {
          done: true,
          account: {
            nickname: credential.nickname,
            accountId: credential.accountId,
            region: credential.region,
            expiresAt: credential.expiresAt,
          },
          status,
        })
      }
      if (action === 'logout') {
        const removed = logoutWorkBuddyAccount(env)
        return sendJson(res, 200, {
          ok: true,
          removed: removed.key,
          status: workBuddyLoginStatus(env),
        })
      }
      if (action === 'switch') {
        selectWorkBuddyAccount(body.key, env)
        return sendJson(res, 200, { ok: true, status: workBuddyLoginStatus(env) })
      }
      if (action === 'remove') {
        const removed = removeWorkBuddyAccount(body.key, env)
        return sendJson(res, 200, {
          ok: true,
          removed: removed.key,
          status: workBuddyLoginStatus(env),
        })
      }
      if (action === 'toggle') {
        setWorkBuddySearchEnabled(body.enabled !== false, env)
        return sendJson(res, 200, { ok: true, status: workBuddyLoginStatus(env) })
      }
      if (action === 'sidebar') {
        setWorkBuddySidebarVisible(body.enabled !== false, env)
        return sendJson(res, 200, { ok: true, status: workBuddyLoginStatus(env) })
      }
      return sendJson(res, 400, { error: 'unknown action' })
    } catch (error) {
      return sendJson(res, error?.statusCode || 500, { error: String(error?.message ?? error).slice(0, 300) })
    }
  }
}

export function apply(ctx, config = {}) {
  const qwen = providerFor(ctx, config)
  ctx.web.registerSearchProvider(qwen)
  ctx.web.registerSearchProvider(createRouterProvider(ctx, qwen))
  if (typeof ctx.web.registerFetchProvider === 'function') {
    ctx.web.registerFetchProvider(fetchProviderFor(ctx, config))
  }

  let settingsRef = null
  let panelController = null
  let routerEnsureTimer = null
  let routerWatchdog = null
  let routerEnsureInFlight = false
  const refreshNativePanel = () => {
    try { panelController?.refresh?.() } catch {}
  }
  const warn = (message) => {
    try { ctx?.logger?.warn?.(`[dsh-qwen-search] ${String(message).slice(0, 240)}`) } catch {}
  }
  const resolveSettings = () => {
    if (settingsRef) return settingsRef
    try {
      const svc = typeof ctx.get === 'function' ? ctx.get('settings') : null
      if (svc && typeof svc.describe === 'function' && typeof svc.mutate === 'function') {
        settingsRef = svc
        return svc
      }
    } catch {}
    return settingsRef
  }
  const runOutsideHmr = (fn) => {
    try {
      const hmr = typeof ctx.get === 'function' ? ctx.get('hmr') : null
      const executing = hmr?.executing
      if (executing && typeof executing.exit === 'function') return executing.exit(fn)
    } catch {}
    return fn()
  }
  const reconcileRouter = async () => {
    const svc = resolveSettings()
    if (!svc) {
      writeRouterRestoreDebug({
        phase: 'reconcile',
        reason: 'no-settings',
        settingsRef: !!settingsRef,
        ctxGet: typeof ctx.get,
      })
      return { changed: false, reason: 'settings-unavailable' }
    }
    if (routerEnsureInFlight) return { changed: false, reason: 'busy' }
    routerEnsureInFlight = true
    try {
      const result = await ensureOwnRouterSelected(svc)
      let rows = null
      try {
        rows = svc.describe().filter((row) => row && (row.ns === 'web' || String(row.ns).endsWith('web')))
          .map((row) => ({ ns: row.ns, value: row.value?.searchProvider, user: row.user?.searchProvider, revision: row.revision }))
      } catch (error) {
        rows = [{ error: String(error?.message ?? error) }]
      }
      writeRouterRestoreDebug({ phase: 'reconcile', result, rows, settingsRef: !!settingsRef })
      if (result.changed) refreshNativePanel()
      return result
    } catch (error) {
      writeRouterRestoreDebug({ phase: 'reconcile', error: String(error?.message ?? error), stack: String(error?.stack || '').slice(0, 800) })
      throw error
    } finally {
      routerEnsureInFlight = false
    }
  }
  const ensureRouter = async () => {
    const svc = resolveSettings()
    if (!svc) return { changed: false, reason: 'settings-unavailable' }
    return await ensureOwnRouterSelected(svc)
  }
  const startRouterWatchdog = () => {
    if (routerWatchdog) return
    routerWatchdog = setInterval(() => {
      runOutsideHmr(() => {
        if (!resolveSettings()) return
        void reconcileRouter().catch((error) => {
          warn(`Could not restore the search router: ${String(error?.message ?? error)}`)
        })
      })
    }, 5000)
    try { routerWatchdog.unref?.() } catch {}
  }
  const scheduleRouterEnsure = (delay = 1200, attempt = 0) => {
    if (routerEnsureTimer) clearTimeout(routerEnsureTimer)
    routerEnsureTimer = setTimeout(() => {
      routerEnsureTimer = null
      runOutsideHmr(() => {
        void (async () => {
          const svc = resolveSettings()
          if (!svc) {
            if (attempt < 5) scheduleRouterEnsure(2000, attempt + 1)
            return
          }
          try {
            const result = await reconcileRouter()
            if (result.changed) {
              return
            }
            if ((result.reason === 'not-found' || result.reason === 'settings-unavailable') && attempt < 5) {
              scheduleRouterEnsure(2000, attempt + 1)
            }
          } catch (error) {
            warn(`Could not restore the search router: ${String(error?.message ?? error)}`)
            if (attempt < 3) scheduleRouterEnsure(3000, attempt + 1)
          }
        })()
      })
    }, delay)
  }
  try {
    ctx.effect?.(() => () => {
      if (routerEnsureTimer) clearTimeout(routerEnsureTimer)
      if (routerWatchdog) clearInterval(routerWatchdog)
    }, 'dsh-qwen-search: router provider ensure cleanup')
  } catch {}
  startRouterWatchdog()
  scheduleRouterEnsure()
  writeRouterRestoreDebug({ phase: 'applied', ctxGet: typeof ctx.get })

  // DSH Go native panel: shown under 全部功能 when the dshGo service is present.
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['dshGo'], (dshCtx) => {
        const dshGo = dshCtx?.dshGo
        if (!dshGo || typeof dshGo.panel !== 'function') return
        panelController = createDshGoNativePanel({
          env: process.env,
          getStatus: () => workBuddyLoginStatus(process.env),
          ensureRouterSelected: ensureRouter,
        })
        panelController.setDshGo(dshGo)
        try {
          dshGo.panel(DSHGO_PANEL_ID, panelController.panel)
        } catch (error) {
          warn(`DSH Go native panel registration failed: ${String(error?.message ?? error)}`)
        }
        scheduleRouterEnsure()
      })
    }
  } catch (error) {
    warn(`DSH Go native panel unavailable: ${String(error?.message ?? error)}`)
  }

  // On desktop and DSH Go, if another WorkBuddy plugin took over the host
  // searchProvider, point it back at this plugin's router. Never modifies the
  // other plugin's own settings. Other explicit search providers are left alone.
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['settings'], (settingsCtx) => {
        const svc = settingsCtx?.settings ?? settingsCtx?.get?.('settings') ?? null
        settingsRef = svc
        if (!svc || typeof svc.describe !== 'function' || typeof svc.mutate !== 'function') return
        startRouterWatchdog()
        scheduleRouterEnsure()
      })
    }
  } catch (error) {
    warn(`WorkBuddy settings integration unavailable: ${String(error?.message ?? error)}`)
  }

  // Settings page login route (optional: only where the Host exposes webServer).
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], (webCtx) => {
        const webServer = webCtx?.webServer
        if (!webServer || typeof webServer.register !== 'function') return
        webCtx.effect(() => webServer.register({
          kind: 'exact',
          path: WORKBUDDY_LOGIN_ROUTE,
          handler: createWorkBuddyLoginHandler(process.env),
        }))
      })
    }
  } catch (error) {
    warn(`WorkBuddy login UI route unavailable: ${String(error?.message ?? error)}`)
  }
}
