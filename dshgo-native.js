/**
 * DSH Go native integration for dsh-qwen-search.
 *
 * The native panel mirrors the desktop settings. When accounts saved by a
 * WorkBuddy plugin exist, it shows only those read-only accounts and depends
 * on them; otherwise it manages this plugin's own WorkBuddy login/accounts
 * (add / switch / sign out / delete) and search switch. It never modifies
 * dsh-go-workbuddy's configuration.
 */
import {
  startWorkBuddyLogin,
  waitForWorkBuddyLogin,
  saveWorkBuddyCredential,
  workBuddySearchEnabled,
  setWorkBuddySearchEnabled,
  selectWorkBuddyAccount,
  removeWorkBuddyAccount,
  logoutWorkBuddyAccount,
} from './workbuddy-login-core.js'

export const DSHGO_PANEL_ID = 'qwen-search'
const OWN_ROUTER_ID = 'dsh-qwen-websearch-auto'
export const WORKBUDDY_SEARCH_IDS = ['dsh-connect-workbuddy-search', 'dsh-go-workbuddy-search']
export function isWorkBuddySearchProviderId(id) {
  return typeof id === 'string' && /workbuddy/i.test(id) && /search/i.test(id)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const VAULT_NOTE_ZH = '标有「WorkBuddy 插件」的账号由 WorkBuddy 插件（dsh-connect-workbuddy / 手机上的 dsh-go-workbuddy）保存，不能在本页删除或退出；请到 设置 → WorkBuddy（手机上的 WB 面板/胶囊）里退出登录。'
const VAULT_ACTIVE_ZH = '当前账号来自 WorkBuddy 插件；要退出它，请到 设置 → WorkBuddy（手机上的 WB 面板/胶囊）里退出登录。'
const VAULT_NOTE_EN = 'Accounts marked “WorkBuddy plugin” are saved by the WorkBuddy plugin (dsh-connect-workbuddy on desktop, dsh-go-workbuddy on mobile) and cannot be removed or signed out here. Sign out in Settings → WorkBuddy (or the WB panel/capsule on the phone).'
const VAULT_ACTIVE_EN = 'The current account comes from the WorkBuddy plugin. To sign it out, go to Settings → WorkBuddy (or the WB panel/capsule on the phone).'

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

function expiresMs(value) {
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  return n < 1e12 ? n * 1000 : n
}

function clockTime(ms) {
  const date = new Date(Number(ms))
  if (!Number.isFinite(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function lastSearchText(last, zh) {
  if (!last || typeof last !== 'object') {
    return zh ? '最近一次搜索：暂无记录（搜索一次后刷新查看）' : 'Last search: no record yet (run a search and refresh)'
  }
  const providerId = String(last.providerId || '').trim()
  let label
  switch (last.kind) {
    case 'workbuddy-provider':
      label = zh ? `WorkBuddy 提供方（${providerId || '未知'}，积分搜索）` : `WorkBuddy provider (${providerId || 'unknown'}, credit search)`
      break
    case 'workbuddy-native':
      label = zh ? '本插件 WorkBuddy 原生桥（不计积分）' : "This plugin's WorkBuddy native bridge (no credits)"
      break
    case 'model-route':
      label = zh ? `模型路由回退（${providerId || '未知'}）` : `Model-route fallback (${providerId || 'unknown'})`
      break
    case 'qwen-fallback':
      label = zh ? 'Qwen 兜底（qwen-token-plan）' : 'Qwen fallback (qwen-token-plan)'
      break
    default:
      label = zh ? `未知路径（${providerId || String(last.kind || '未知')}）` : `Unknown route (${providerId || String(last.kind || 'unknown')})`
  }
  const time = clockTime(last.at)
  return zh ? `最近一次搜索：${time ? `${time} · ` : ''}${label}` : `Last search: ${time ? `${time} · ` : ''}${label}`
}

/**
 * If a WorkBuddy plugin took over the host `web.searchProvider`, point it back
 * at this plugin's router when running on DSH Go. Other explicit choices are
 * left alone; only WorkBuddy search provider ids are replaced. Known ids and
 * any other registered id containing both `workbuddy` and `search` are
 * recognized (desktop uses dsh-connect-workbuddy-search, DSH Go uses
 * dsh-go-workbuddy-search on current versions).
 */
export async function ensureOwnRouterSelected(settings) {
  if (!settings || typeof settings.describe !== 'function' || typeof settings.mutate !== 'function') {
    return { changed: false, reason: 'settings-unavailable' }
  }
  const findRow = () => {
    try {
      const rows = settings.describe()
      return Array.isArray(rows) ? rows.find((row) => row && row.ns === 'web') : undefined
    } catch {
      return undefined
    }
  }
  const currentProvider = (row) => {
    const candidates = [row?.value?.searchProvider, row?.user?.searchProvider, row?.base?.searchProvider]
    for (const value of candidates) {
      if (typeof value === 'string' && value !== '') return value
    }
    return ''
  }
  let row = findRow()
  if (!row) return { changed: false, reason: 'not-found' }
  if (!isWorkBuddySearchProviderId(currentProvider(row))) return { changed: false, reason: 'not-taken-over' }

  let lastError
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await settings.mutate('web', [{ op: 'set', path: ['searchProvider'], value: OWN_ROUTER_ID }], row.revision)
      return { changed: true, reason: 'router-selected' }
    } catch (error) {
      lastError = error
      if (error?.code === 'SETTINGS_CONFLICT') {
        await sleep(150)
        row = findRow()
        if (!row) return { changed: false, reason: 'not-found' }
        if (!isWorkBuddySearchProviderId(currentProvider(row))) return { changed: false, reason: 'not-taken-over' }
        continue
      }
      break
    }
  }
  throw lastError ?? new Error('failed to restore the Qwen search router')
}

/**
 * Build the DSH Go native panel controller.
 *
 * options:
 *   env                    environment for login/credential helpers
 *   getStatus              () => workBuddyLoginStatus() result
 *   ensureRouterSelected   optional async () => ensureOwnRouterSelected(settings)
 */
export function createDshGoNativePanel(options = {}) {
  const env = options.env || process.env
  const getStatus = typeof options.getStatus === 'function' ? options.getStatus : () => ({})
  const ensureRouterSelected = typeof options.ensureRouterSelected === 'function'
    ? options.ensureRouterSelected
    : async () => {}

  let dshGoRef = null
  let loginState = { phase: 'idle' }
  let pendingDeleteKey = ''
  let pendingDeleteAt = 0

  function sourceLabel(account, zh) {
    if (account?.source === 'plugin') return zh ? '本插件' : 'this plugin'
    return zh ? 'WorkBuddy 插件（只读）' : 'WorkBuddy plugin (read-only)'
  }

  function regionLabel(region, zh) {
    return region === 'global' ? (zh ? '国际版' : 'Global') : (zh ? '国内版' : 'CN')
  }

  function accountDisplayName(account, zh) {
    return account?.nickname || account?.accountId || (zh ? '未命名账号' : 'Unnamed account')
  }

  function buildPatch(zh) {
    let status = {}
    try { status = getStatus() || {} } catch {}
    const allAccounts = Array.isArray(status.accounts) ? status.accounts : []
    const readOnlyAccounts = allAccounts.filter((account) => account && account.source !== 'plugin')
    // When a WorkBuddy plugin account exists, depend on it and show only it.
    // This plugin's own accounts stay saved as hidden fallbacks.
    const accounts = readOnlyAccounts.length > 0
      ? readOnlyAccounts
      : allAccounts.filter((account) => account && account.source === 'plugin')
    const active = accounts.find((account) => account && account.active) || accounts[0] || null
    const ownAccounts = accounts.filter((account) => account && account.source === 'plugin')
    const nonActiveOwn = ownAccounts.filter((account) => account.key !== active?.key)
    const enabled = status.workbuddyEnabled !== false

    const loginText = accounts.length > 0
      ? (zh ? `WorkBuddy 登录：已登录（${accounts.length} 个账号）` : `WorkBuddy sign-in: signed in (${accounts.length} account${accounts.length === 1 ? '' : 's'})`)
      : (zh ? 'WorkBuddy 登录：未登录' : 'WorkBuddy sign-in: not signed in')
    const searchText = enabled
      ? (zh ? 'WorkBuddy 搜索：已开启' : 'WorkBuddy search: on')
      : (zh ? 'WorkBuddy 搜索：已关闭' : 'WorkBuddy search: off')
    const lastSearch = lastSearchText(status.lastSearch, zh)
    const activeExpired = active ? (() => {
      const ms = expiresMs(active.expiresAt)
      return ms > 0 && ms <= Date.now()
    })() : false
    const accountText = active
      ? (zh
        ? `当前账号：${accountDisplayName(active, zh)} · ${sourceLabel(active, zh)}${activeExpired ? ' · 已过期' : ''}`
        : `Current account: ${accountDisplayName(active, zh)} · ${sourceLabel(active, zh)}${activeExpired ? ' · expired' : ''}`)
      : (zh ? '还没有 WorkBuddy 账号。' : 'No WorkBuddy account yet.')

    const accountItems = accounts.map((account) => {
      const name = accountDisplayName(account, zh)
      const meta = [regionLabel(account.region, zh), sourceLabel(account, zh)]
      const exp = expiresMs(account.expiresAt)
      if (exp > 0 && exp <= Date.now()) meta.push(zh ? '已过期' : 'expired')
      const isActive = account.key === active?.key
      return {
        title: clip(name, 24),
        subtitle: clip(meta.join(' · '), 60),
        trailing: isActive ? (zh ? '当前' : 'now') : (zh ? '切换' : 'switch'),
        tone: isActive ? 'good' : 'muted',
        ...(isActive ? {} : { action: { id: 'switch-account', args: { key: account.key } } }),
      }
    })

    const deleteActions = nonActiveOwn.slice(0, 4).map((account) => {
      const name = accountDisplayName(account, zh)
      const confirming = pendingDeleteKey === account.key && Date.now() - pendingDeleteAt < 10000
      return {
        label: clip(confirming
          ? (zh ? `确认删除：${name}` : `Confirm delete: ${name}`)
          : (zh ? `删除：${name}` : `Delete: ${name}`), 20),
        action: { id: 'delete-account', args: { key: account.key } },
        style: 'plain',
      }
    })

    let hint
    let hintTone = 'info'
    if (loginState.phase === 'waiting') {
      hint = zh ? '登录进行中：请在浏览器完成 WorkBuddy 登录，完成后会自动保存。' : 'Sign-in is in progress. Finish it in the browser; it saves automatically.'
    } else if (loginState.phase === 'error') {
      hint = zh ? `登录失败：${loginState.error || '请重试'}` : `Sign-in failed: ${loginState.error || 'try again'}`
      hintTone = 'warn'
    } else if (!enabled) {
      hint = zh ? 'WorkBuddy 搜索已关闭；搜索会按模型路由回退到千问 / DeepSeek。点下面按钮可以重新开启。' : 'WorkBuddy search is off; search falls back to Qwen / DeepSeek by model route. Tap below to turn it on.'
      hintTone = 'warn'
    } else if (readOnlyAccounts.length > 0) {
      hint = zh ? `${VAULT_NOTE_ZH}\n${VAULT_ACTIVE_ZH}` : `${VAULT_NOTE_EN} ${VAULT_ACTIVE_EN}`
      hintTone = 'warn'
    } else if (!accounts.length) {
      hint = zh ? '还没有 WorkBuddy 账号。点下面的「登录 WorkBuddy」，登录后可添加多个账号，不依赖其他插件。' : 'No WorkBuddy account yet. Tap “Sign in to WorkBuddy” below; you can add several accounts without any other plugin.'
      hintTone = 'warn'
    } else if (activeExpired) {
      hint = zh ? '当前账号的登录已过期，请重新登录或切换到其他账号。' : 'The current account has expired; sign in again or switch accounts.'
      hintTone = 'warn'
    } else if (nonActiveOwn.length > 0) {
      hint = zh ? '搜索使用本插件保存的 WorkBuddy 账号；点账号可切换，点下面可删除其他本插件账号。' : 'Search uses this plugin\'s WorkBuddy accounts. Tap an account to switch; delete other owned accounts below.'
    } else {
      hint = zh ? '搜索使用本插件保存的 WorkBuddy 账号，不依赖其他插件；详细设置还在网页版。' : 'Search uses the WorkBuddy account saved by this plugin, without other plugins; detailed settings remain in the web panel.'
    }

    const actions = [
      {
        label: ownAccounts.length > 0 ? (zh ? '添加账号' : 'Add account') : (zh ? '登录 WorkBuddy' : 'Sign in to WorkBuddy'),
        action: 'login',
        style: 'primary',
      },
      {
        label: enabled ? (zh ? '关闭 WorkBuddy 搜索' : 'Turn off WorkBuddy search') : (zh ? '开启 WorkBuddy 搜索' : 'Turn on WorkBuddy search'),
        action: 'toggle-search',
      },
    ]
    if (active && active.source === 'plugin') {
      actions.push({ label: zh ? '退出登录' : 'Sign out', action: 'logout' })
    }
    actions.push({ label: zh ? '刷新' : 'Refresh', action: 'refresh' })

    return {
      loginText,
      searchText,
      lastSearchText: lastSearch,
      accountText,
      accountItems,
      deleteActions,
      hint: clip(hint, 600),
      hintTone,
      actions,
    }
  }

  async function startLoginAction(zh) {
    if (loginState.phase === 'waiting') {
      return { toast: clip(zh ? '登录进行中，请完成浏览器里的授权' : 'Sign-in is already in progress', 60) }
    }
    pendingDeleteKey = ''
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
        try { await ensureRouterSelected() } catch {}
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

  async function switchAccountAction(zh, key) {
    if (!key) return { toast: clip(zh ? '没有拿到账号信息' : 'No account selected', 60) }
    try {
      selectWorkBuddyAccount(key, env)
      try { await ensureRouterSelected() } catch {}
      pendingDeleteKey = ''
      return { refresh: true, toast: clip(zh ? '已切换账号' : 'Account switched', 40) }
    } catch (error) {
      return { toast: clip((zh ? '切换账号失败：' : 'Switch failed: ') + String(error?.message ?? error), 120) }
    }
  }

  async function logoutAction(zh) {
    try {
      logoutWorkBuddyAccount(env)
      pendingDeleteKey = ''
      return { refresh: true, toast: clip(zh ? '已退出当前账号' : 'Signed out the current account', 40) }
    } catch (error) {
      return { toast: clip((zh ? '退出登录失败：' : 'Sign-out failed: ') + String(error?.message ?? error), 120) }
    }
  }

  async function deleteAccountAction(zh, key) {
    if (!key) return { toast: clip(zh ? '没有拿到账号信息' : 'No account selected', 60) }
    const now = Date.now()
    if (pendingDeleteKey !== key || now - pendingDeleteAt > 10000) {
      pendingDeleteKey = key
      pendingDeleteAt = now
      return { refresh: true, toast: clip(zh ? '再点一次确认删除该账号' : 'Tap again to confirm deleting the account', 60) }
    }
    pendingDeleteKey = ''
    pendingDeleteAt = 0
    try {
      removeWorkBuddyAccount(key, env)
      return { refresh: true, toast: clip(zh ? '已删除账号' : 'Account deleted', 40) }
    } catch (error) {
      return { toast: clip((zh ? '删除账号失败：' : 'Delete failed: ') + String(error?.message ?? error), 120) }
    }
  }

  async function toggleSearchAction(zh) {
    try {
      const next = !workBuddySearchEnabled(env)
      setWorkBuddySearchEnabled(next, env)
      try { await ensureRouterSelected() } catch {}
      pendingDeleteKey = ''
      return { refresh: true, toast: clip(zh ? (next ? '已开启 WorkBuddy 搜索' : '已关闭 WorkBuddy 搜索') : (next ? 'WorkBuddy search on' : 'WorkBuddy search off'), 60) }
    } catch (error) {
      return { toast: clip((zh ? '切换开关失败：' : 'Toggle failed: ') + String(error?.message ?? error), 120) }
    }
  }

  const view = (scope, caps) => {
    const zh = isZh(caps)
    return {
      type: 'stack',
      title: zh ? 'Qwen 联网搜索' : 'Qwen Web Search',
      children: [
        {
          type: 'text',
          text: zh ? 'WorkBuddy 优先的联网搜索路由；这里可以登录账号、切换账号和开关搜索。' : 'WorkBuddy-first web search router; sign in, switch accounts and toggle search here.',
          tone: 'muted',
        },
        { type: 'text', text: { $: 'data.searchText' } },
        { type: 'text', text: { $: 'data.lastSearchText' }, tone: 'muted' },
        { type: 'text', text: { $: 'data.loginText' } },
        { type: 'text', text: { $: 'data.accountText' }, tone: 'muted' },
        { type: 'list', items: { $: 'data.accountItems' } },
        { type: 'actions', items: { $: 'data.deleteActions' } },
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
    'switch-account': async (scope, event) => switchAccountAction(isZh(event), String(event?.value?.key ?? '')),
    logout: async (scope, event) => logoutAction(isZh(event)),
    'delete-account': async (scope, event) => deleteAccountAction(isZh(event), String(event?.value?.key ?? '')),
    'toggle-search': async (scope, event) => toggleSearchAction(isZh(event)),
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
