/**
 * DSH Go native integration for dsh-qwen-search.
 *
 * - `ensureWorkBuddyPluginCreditSearch` turns on dsh-go-workbuddy's `webSearch`
 *   once (when the user has installed that WorkBuddy plugin), so its
 *   `dsh-connect-workbuddy-search` provider is registered and searches are
 *   billed to WorkBuddy credits instead of falling back to the unbilled
 *   native bridge.
 * - `createDshGoNativePanel` builds the native "Qwen 联网搜索" panel that
 *   appears under DSH Go's 全部功能 (placement: features).
 */
import {
  startWorkBuddyLogin,
  waitForWorkBuddyLogin,
  saveWorkBuddyCredential,
  workBuddySearchEnabled,
  markWorkBuddyPluginAutoConfigDone,
} from './workbuddy-login-core.js'

const WORKBUDDY_PLUGIN_NS = 'dsh-go-workbuddy'
export const DSHGO_PANEL_ID = 'qwen-search'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function clip(text, max = 80) {
  const value = String(text ?? '')
  if (value.length <= max) return value
  return value.slice(0, Math.max(0, max - 1)) + '…'
}

function isZh(value) {
  const locale = typeof value === 'string'
    ? value
    : (value?.locale ?? value?.lang ?? value?.language ?? 'zh')
  return String(locale).toLowerCase().startsWith('zh')
}

/** Find the dsh-go-workbuddy config row without assuming the service is present. */
export function findWorkBuddyPluginSettingsRow(settings) {
  try {
    const rows = typeof settings?.describe === 'function' ? settings.describe() : []
    if (!Array.isArray(rows)) return undefined
    return rows.find((row) => row && typeof row === 'object' && row.ns === WORKBUDDY_PLUGIN_NS)
  } catch {
    return undefined
  }
}

/**
 * Make sure dsh-go-workbuddy has webSearch enabled. Mutates only that plugin's
 * existing config row; handles SETTINGS_CONFLICT by re-reading the revision.
 * Never throws for a missing settings service or missing plugin.
 */
export async function ensureWorkBuddyPluginCreditSearch(settings, { env = process.env } = {}) {
  if (!settings || typeof settings.describe !== 'function' || typeof settings.mutate !== 'function') {
    return { changed: false, reason: 'settings-unavailable' }
  }
  if (!workBuddySearchEnabled(env)) {
    return { changed: false, reason: 'disabled-by-user' }
  }
  const isEnabled = (row) => {
    const ws = row?.value && typeof row.value === 'object' ? row.value.webSearch : undefined
    return !!(ws && typeof ws === 'object' && ws.enabled === true)
  }
  let row = findWorkBuddyPluginSettingsRow(settings)
  if (!row) return { changed: false, reason: 'not-installed' }
  if (isEnabled(row)) return { changed: false, reason: 'already-enabled' }

  const buildOps = (currentRow) => {
    const ws = currentRow?.value && typeof currentRow.value === 'object' ? currentRow.value.webSearch : undefined
    if (ws && typeof ws === 'object') {
      return [{ op: 'set', path: ['webSearch', 'enabled'], value: true }]
    }
    return [{ op: 'set', path: ['webSearch'], value: { enabled: true } }]
  }

  let lastError
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await settings.mutate(WORKBUDDY_PLUGIN_NS, buildOps(row), row.revision)
      return { changed: true, reason: 'enabled' }
    } catch (error) {
      lastError = error
      if (error?.code === 'SETTINGS_CONFLICT') {
        await sleep(150)
        row = findWorkBuddyPluginSettingsRow(settings)
        if (!row) return { changed: false, reason: 'not-installed' }
        if (isEnabled(row)) return { changed: false, reason: 'already-enabled' }
        continue
      }
      break
    }
  }

  // Last attempt with the whole webSearch object: some settings schemas reject
  // creating a nested leaf even when the parent object is in the schema.
  try {
    const ws = row?.value && typeof row.value === 'object' && row.value.webSearch && typeof row.value.webSearch === 'object'
      ? row.value.webSearch
      : {}
    await settings.mutate(
      WORKBUDDY_PLUGIN_NS,
      [{ op: 'set', path: ['webSearch'], value: { ...ws, enabled: true } }],
      row?.revision,
    )
    return { changed: true, reason: 'enabled' }
  } catch (error) {
    throw lastError ?? error
  }
}

function accountSourceLabel(account, zh) {
  if (account?.source === 'plugin') return zh ? '本插件' : 'this plugin'
  return zh ? 'WorkBuddy 插件' : 'WorkBuddy plugin'
}

/**
 * Build the DSH Go native panel controller.
 *
 * options:
 *   env             environment for login/credential helpers
 *   getSettings     () => settings service | null
 *   getStatus       () => workBuddyLoginStatus() result
 *   isProviderReady () => boolean (is dsh-connect-workbuddy-search registered/usable)
 */
export function createDshGoNativePanel(options = {}) {
  const env = options.env || process.env
  const getSettings = typeof options.getSettings === 'function' ? options.getSettings : () => null
  const getStatus = typeof options.getStatus === 'function' ? options.getStatus : () => ({})
  const isProviderReady = typeof options.isProviderReady === 'function' ? options.isProviderReady : () => false

  let dshGoRef = null
  let loginState = { phase: 'idle' }
  let creditEnableInFlight = false
  let creditActionNotice = ''

  function buildPatch(zh) {
    let status = {}
    try { status = getStatus() || {} } catch {}
    const accounts = Array.isArray(status.accounts) ? status.accounts : []
    const active = accounts.find((account) => account && account.active) || accounts[0] || null
    let settings = null
    try { settings = getSettings() } catch {}
    const row = findWorkBuddyPluginSettingsRow(settings)
    const hasWorkBuddyPlugin = !!row
    const pluginWebSearch = !!(row?.value && typeof row.value === 'object' && row.value.webSearch
      && typeof row.value.webSearch === 'object' && row.value.webSearch.enabled === true)
    let providerReady = false
    try { providerReady = !!isProviderReady() } catch {}

    const statusText = accounts.length > 0
      ? (zh ? `WorkBuddy 登录：已登录（${accounts.length} 个账号）` : `WorkBuddy sign-in: signed in (${accounts.length} account${accounts.length === 1 ? '' : 's'})`)
      : (zh ? 'WorkBuddy 登录：未登录' : 'WorkBuddy sign-in: not signed in')

    const creditText = providerReady
      ? (zh ? 'WorkBuddy 积分搜索：已启用（走 WorkBuddy 插件的积分）' : 'WorkBuddy credit search: enabled (uses the WorkBuddy plugin account)')
      : (hasWorkBuddyPlugin
        ? (zh ? 'WorkBuddy 积分搜索：未启用（当前不扣 WorkBuddy 积分）' : 'WorkBuddy credit search: off (WorkBuddy credits are not used)')
        : (zh ? 'WorkBuddy 搜索：使用本插件的原生桥接' : 'WorkBuddy search: using this plugin\'s native bridge'))

    const accountText = active
      ? (zh
        ? `当前账号：${active.nickname || active.accountId || '未命名账号'} · ${accountSourceLabel(active, zh)}`
        : `Account: ${active.nickname || active.accountId || 'unnamed'} · ${accountSourceLabel(active, zh)}`)
      : (zh ? '还没有 WorkBuddy 账号。' : 'No WorkBuddy account yet.')

    let hint
    let hintTone = 'info'
    if (loginState.phase === 'waiting') {
      hint = zh ? '登录进行中：请在浏览器完成 WorkBuddy 登录，完成后会自动保存。' : 'Sign-in is in progress. Finish it in the browser; it saves automatically.'
    } else if (loginState.phase === 'error') {
      hint = zh ? `登录失败：${loginState.error || '请重试'}` : `Sign-in failed: ${loginState.error || 'try again'}`
      hintTone = 'warn'
    } else if (status.workbuddyEnabled === false) {
      hint = zh ? '本插件的 WorkBuddy 搜索总开关已关闭；可在网页版设置里开启。' : 'WorkBuddy search is turned off in this plugin (web settings).'
      hintTone = 'warn'
    } else if (hasWorkBuddyPlugin && !pluginWebSearch) {
      hint = creditActionNotice || (zh ? 'dsh-go-workbuddy 的 WorkBuddy 积分搜索还没开启，点下面的按钮即可启用。' : 'WorkBuddy credit search in dsh-go-workbuddy is off; tap the button below to enable it.')
      hintTone = 'warn'
    } else if (accounts.length === 0) {
      hint = hasWorkBuddyPlugin
        ? (zh ? '还没有 WorkBuddy 登录态：请在 WorkBuddy 插件里点输入框上方的 WB 胶囊登录。' : 'No WorkBuddy sign-in yet: tap the WB capsule above the composer in the WorkBuddy plugin.')
        : (zh ? '点下面的「登录 WorkBuddy」完成登录。' : 'Tap “Sign in to WorkBuddy” below to sign in.')
      hintTone = 'warn'
    } else if (providerReady) {
      hint = zh ? '搜索会优先使用已登录的 WorkBuddy 账号；账号管理在网页版设置里。' : 'Search prefers the signed-in WorkBuddy account; account management is in the web settings.'
    } else {
      hint = zh ? '搜索会优先使用已保存的 WorkBuddy 登录态。' : 'Search prefers the saved WorkBuddy login.'
    }

    const actions = []
    if (!hasWorkBuddyPlugin) {
      actions.push({
        label: zh ? '登录 WorkBuddy' : 'Sign in to WorkBuddy',
        action: 'login',
        style: 'primary',
      })
    }
    if (hasWorkBuddyPlugin && !pluginWebSearch) {
      actions.push({
        label: zh ? '启用 WorkBuddy 积分搜索' : 'Enable WorkBuddy credit search',
        action: 'enable-credit',
        style: 'primary',
      })
    }
    actions.push({ label: zh ? '刷新' : 'Refresh', action: 'refresh' })

    return {
      statusText,
      creditText,
      accountText,
      hint: clip(hint, 180),
      hintTone,
      actions,
    }
  }

  async function startLoginAction(zh) {
    if (loginState.phase === 'waiting') {
      return { toast: clip(zh ? '登录进行中，请完成浏览器里的授权' : 'Sign-in is already in progress', 60) }
    }
    let session
    try {
      session = await startWorkBuddyLogin({ region: 'cn' })
    } catch (error) {
      const message = String(error?.message ?? error)
      loginState = { phase: 'error', error: message.slice(0, 120) }
      return { toast: clip((zh ? '获取登录链接失败：' : 'Could not get the sign-in link: ') + message, 120) }
    }
    loginState = { phase: 'waiting', startedAt: Date.now() }
    void (async () => {
      try {
        const result = await waitForWorkBuddyLogin(session)
        saveWorkBuddyCredential(result.credential, env)
        loginState = { phase: 'done', nickname: result.credential?.nickname || '', at: Date.now() }
      } catch (error) {
        loginState = { phase: 'error', error: String(error?.message ?? error).slice(0, 120), at: Date.now() }
      }
      try { dshGoRef?.refresh?.(DSHGO_PANEL_ID, {}) } catch {}
    })()
    return {
      link: session.authUrl,
      toast: clip(zh ? '请在浏览器完成 WorkBuddy 登录，回来自动生效' : 'Finish WorkBuddy sign-in in your browser', 60),
    }
  }

  async function enableCreditAction(zh) {
    if (creditEnableInFlight) {
      return { toast: clip(zh ? '正在启用 WorkBuddy 积分搜索…' : 'Enabling WorkBuddy credit search…', 60) }
    }
    const settings = typeof getSettings === 'function' ? getSettings() : null
    creditEnableInFlight = true
    creditActionNotice = ''
    // settings.mutate can take a few seconds on the first write (profile lock /
    // plugin reload), while a native action response is expected within 3s.
    // Finish the write in the background and let the panel refresh itself.
    void (async () => {
      try {
        const result = await ensureWorkBuddyPluginCreditSearch(settings, { env })
        if (result.changed || result.reason === 'already-enabled') {
          if (result.changed) {
            try { markWorkBuddyPluginAutoConfigDone(env) } catch {}
          }
          creditActionNotice = ''
        } else if (result.reason === 'disabled-by-user') {
          creditActionNotice = zh ? '本插件的 WorkBuddy 搜索总开关已关闭，请先在网页版设置里开启。' : 'WorkBuddy search is off in this plugin; enable it in the web settings first.'
        } else if (result.reason === 'not-installed') {
          creditActionNotice = zh ? '未检测到 dsh-go-workbuddy 插件' : 'dsh-go-workbuddy is not installed.'
        } else {
          creditActionNotice = zh ? `暂时无法启用 WorkBuddy 积分搜索（${result.reason}）` : `Could not enable WorkBuddy credit search (${result.reason}).`
        }
      } catch (error) {
        creditActionNotice = (zh ? '启用失败：' : 'Failed: ') + String(error?.message ?? error)
      } finally {
        creditEnableInFlight = false
        try { dshGoRef?.refresh?.(DSHGO_PANEL_ID, {}) } catch {}
      }
    })()
    return { toast: clip(zh ? '正在启用 WorkBuddy 积分搜索…' : 'Enabling WorkBuddy credit search…', 60) }
  }

  const view = (scope, caps) => {
    const zh = isZh(caps)
    return {
      type: 'stack',
      title: zh ? 'Qwen 联网搜索' : 'Qwen Web Search',
      children: [
        {
          type: 'text',
          text: zh ? 'WorkBuddy 优先的联网搜索路由；这里可以查看登录和搜索状态。' : 'WorkBuddy-first web search router; check sign-in and search status here.',
          tone: 'muted',
        },
        { type: 'text', text: { $: 'data.statusText' } },
        { type: 'text', text: { $: 'data.creditText' } },
        { type: 'text', text: { $: 'data.accountText' }, tone: 'muted' },
        { type: 'callout', text: { $: 'data.hint' }, tone: { $: 'data.hintTone' } },
        { type: 'actions', items: { $: 'data.actions' } },
      ],
    }
  }

  const data = (scope, emit, caps) => {
    const zh = isZh(caps)
    let stopped = false
    const tick = () => {
      if (stopped) return
      try { emit(buildPatch(zh)) } catch {}
    }
    tick()
    const timer = setInterval(tick, 5000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }

  const actions = {
    login: async (scope, event) => startLoginAction(isZh(event)),
    'enable-credit': async (scope, event) => enableCreditAction(isZh(event)),
    refresh: async () => ({ refresh: true }),
  }

  return {
    panel: { view, data, actions },
    setDshGo(service) { dshGoRef = service },
    refresh() {
      try { dshGoRef?.refresh?.(DSHGO_PANEL_ID, {}) } catch {}
    },
    buildPatch(zh) { return buildPatch(!!zh) },
    getLoginState() { return loginState },
  }
}
