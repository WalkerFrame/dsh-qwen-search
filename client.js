/**
 * Settings UI for dsh-qwen-search.
 *
 * The same WorkBuddy login/account panel is registered in two places:
 *   - Settings → WorkBuddy 登录            (settings.section)
 *   - Plugins → Qwen 联网搜索 → 设置 tab   (plugins.bundle.settings)
 *
 * It shows the WorkBuddy master switch, every saved account (plugin-owned and
 * read-only dsh-connect-workbuddy vault accounts), and runs the browser login
 * flow through the Host route /plugins/dsh-qwen-search/workbuddy-login.
 */
window.__ModuleLoader__.load({
  id: 'dsh-qwen-search',
  factory(require) {
    const React = require('react')
    const e = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const PACKAGE_NAME = 'dsh-qwen-search'
    const NAMESPACE = 'settings.dsh-qwen-search'
    const SECTION_ID = 'dsh-qwen-search-workbuddy-login'
    const ROUTE = '/plugins/dsh-qwen-search/workbuddy-login'
    const POLL_MS = 2000

    // Shared by every panel instance and the slot-registration controller.
    const sidebarState = { visible: true, listeners: new Set() }
    function publishSidebarVisibility(visible) {
      const next = visible !== false
      sidebarState.visible = next
      for (const listener of Array.from(sidebarState.listeners)) {
        try { listener(next) } catch {}
      }
    }

    const zh = {
      'nav.label': 'WorkBuddy 登录',
      'title': 'WorkBuddy 登录',
      'intro': '登录 WorkBuddy 后，联网搜索会优先使用 WorkBuddy（快、带摘要），不需要安装 dsh-connect-workbuddy 插件。',
      'sidebarToggleTitle': '在设置侧栏显示「WorkBuddy 登录」',
      'sidebarToggleHint': '关闭后，点头像进入设置时侧栏不再显示「WorkBuddy 登录」入口；在本页（插件 → Qwen 联网搜索 → 设置）仍可重新打开。',
      'sidebarFailed': '切换侧栏入口失败：{message}',
      'toggleTitle': '优先使用 WorkBuddy 搜索',
      'toggleHint': '开启时联网搜索优先走 WorkBuddy；关闭后不使用 WorkBuddy，按当前模型路由回退到千问 / DeepSeek。登录凭据会保留。',
      'toggleFailed': '切换开关失败：{message}',
      'lastSearchTitle': '最近一次搜索路由',
      'lastSearchNone': '暂无记录（搜索一次后刷新查看）',
      'lastSearchNote': '这里只显示搜索实际走的路径，不显示 WorkBuddy 积分余额；显示“积分搜索”才表示走了对方的 WorkBuddy 搜索提供方。',
      'lastWorkBuddyProvider': 'WorkBuddy 提供方（{providerId}，积分搜索）',
      'lastWorkBuddyNative': '本插件 WorkBuddy 原生桥（不计积分）',
      'lastModelRoute': '模型路由回退（{providerId}）',
      'lastQwenFallback': 'Qwen 兜底（qwen-token-plan）',
      'lastUnknownRoute': '未知路径（{providerId}）',
      'checking': '正在检查登录状态…',
      'loggedIn': '已登录',
      'notLoggedIn': '未登录',
      'sourcePlugin': '本插件',
      'sourceWorkBuddyPlugin': 'WorkBuddy 插件',
      'regionCn': '国内版',
      'regionGlobal': '国际版',
      'expires': '有效期至 {time}',
      'expired': '已过期，请重新登录或切换账号',
      'loginBtn': '登录 WorkBuddy',
      'addAccount': '添加账号',
      'logoutBtn': '退出登录',
      'accountsTitle': 'WorkBuddy 账号（{count}）',
      'accountsEmpty': '还没有已保存的 WorkBuddy 账号，点下面的按钮登录。',
      'activeBadge': '当前使用',
      'useAccount': '使用',
      'deleteAccount': '删除',
      'unnamedAccount': '未命名账号',
      'vaultNote': '标有「WorkBuddy 插件」的账号由 WorkBuddy 插件（dsh-connect-workbuddy / 手机上的 dsh-go-workbuddy）保存，不能在本页删除或退出；请到 设置 → WorkBuddy（手机上的 WB 面板/胶囊）里退出登录。',
      'vaultActiveHint': '当前账号来自 WorkBuddy 插件；要退出它，请到 设置 → WorkBuddy（手机上的 WB 面板/胶囊）里退出登录。',
      'statusError': '获取登录状态失败：{message}',
      'starting': '正在获取登录链接…',
      'waitingTitle': '完成 WorkBuddy 登录',
      'waitingHint': '点击下面的按钮打开 WorkBuddy 登录页（扫码或账号登录）。登录完成后，这里会自动更新。',
      'openLogin': '打开 WorkBuddy 登录页',
      'copyLink': '复制链接',
      'copied': '已复制',
      'copyFailed': '复制失败，请长按下面的链接手动复制',
      'waitingStatus': '等待登录中… 已等待 {seconds} 秒',
      'linkHint': '链接 10 分钟内有效，仅用于本次登录。',
      'cancel': '取消',
      'doneTitle': '登录成功',
      'doneHint': '这个账号已保存，并已设为当前使用；联网搜索会优先走 WorkBuddy。',
      'finish': '完成',
      'retry': '重试',
      'close': '关闭',
      'failure': '操作失败：{message}',
      'logoutFailed': '退出登录失败：{message}',
      'switchFailed': '切换账号失败：{message}',
      'removeFailed': '删除账号失败：{message}',
    }
    const en = {
      'nav.label': 'WorkBuddy sign-in',
      'title': 'WorkBuddy sign-in',
      'intro': 'After signing in, web search prefers WorkBuddy (fast, with snippets). The dsh-connect-workbuddy plugin is not required.',
      'sidebarToggleTitle': 'Show “WorkBuddy sign-in” in the Settings sidebar',
      'sidebarToggleHint': 'When off, the Settings sidebar (after clicking your avatar) no longer lists WorkBuddy sign-in. You can turn it back on here on this plugin’s Settings tab.',
      'sidebarFailed': 'Could not change the sidebar entry: {message}',
      'toggleTitle': 'Prefer WorkBuddy search',
      'toggleHint': 'When on, web search uses WorkBuddy first. When off, WorkBuddy is not used and search falls back by model route to Qwen or DeepSeek. Saved accounts are kept.',
      'toggleFailed': 'Could not change the switch: {message}',
      'lastSearchTitle': 'Last search route',
      'lastSearchNone': 'No record yet (run a search and refresh)',
      'lastSearchNote': 'This only shows the route actually used, not the WorkBuddy credit balance. “credit search” means the other WorkBuddy provider was used.',
      'lastWorkBuddyProvider': 'WorkBuddy provider ({providerId}, credit search)',
      'lastWorkBuddyNative': "This plugin's WorkBuddy native bridge (no credits)",
      'lastModelRoute': 'Model-route fallback ({providerId})',
      'lastQwenFallback': 'Qwen fallback (qwen-token-plan)',
      'lastUnknownRoute': 'Unknown route ({providerId})',
      'checking': 'Checking sign-in status…',
      'loggedIn': 'Signed in',
      'notLoggedIn': 'Not signed in',
      'sourcePlugin': 'This plugin',
      'sourceWorkBuddyPlugin': 'WorkBuddy plugin',
      'regionCn': 'China',
      'regionGlobal': 'Global',
      'expires': 'Expires {time}',
      'expired': 'Expired; sign in again or switch accounts',
      'loginBtn': 'Sign in to WorkBuddy',
      'addAccount': 'Add account',
      'logoutBtn': 'Sign out',
      'accountsTitle': 'WorkBuddy accounts ({count})',
      'accountsEmpty': 'No WorkBuddy accounts saved yet. Use the button below to sign in.',
      'activeBadge': 'In use',
      'useAccount': 'Use',
      'deleteAccount': 'Delete',
      'unnamedAccount': 'Unnamed account',
      'vaultNote': 'Accounts marked “WorkBuddy plugin” are saved by the WorkBuddy plugin (dsh-connect-workbuddy on desktop, dsh-go-workbuddy on mobile) and cannot be removed or signed out here. Sign out in Settings → WorkBuddy (or the WB panel/capsule on the phone).',
      'vaultActiveHint': 'The active account comes from the WorkBuddy plugin. To sign it out, open Settings → WorkBuddy (or the WB panel/capsule on the phone).',
      'statusError': 'Could not read sign-in status: {message}',
      'starting': 'Requesting a sign-in link…',
      'waitingTitle': 'Finish WorkBuddy sign-in',
      'waitingHint': 'Open the WorkBuddy sign-in page with the button below (QR code or account login). This dialog updates automatically once you finish.',
      'openLogin': 'Open WorkBuddy sign-in page',
      'copyLink': 'Copy link',
      'copied': 'Copied',
      'copyFailed': 'Copy failed; select and copy the link below',
      'waitingStatus': 'Waiting for sign-in… {seconds}s',
      'linkHint': 'The link is valid for 10 minutes and only for this sign-in.',
      'cancel': 'Cancel',
      'doneTitle': 'Signed in',
      'doneHint': 'The account was saved and made active; web search now prefers WorkBuddy.',
      'finish': 'Done',
      'retry': 'Retry',
      'close': 'Close',
      'failure': 'Something went wrong: {message}',
      'logoutFailed': 'Sign-out failed: {message}',
      'switchFailed': 'Could not switch account: {message}',
      'removeFailed': 'Could not delete account: {message}',
    }

    const styles = {
      root: {
        maxWidth: '760px', width: '100%', boxSizing: 'border-box', padding: '4px 0 24px',
        color: 'var(--dsw-alias-label-primary, inherit)', fontSize: '14px', lineHeight: 1.6,
      },
      title: { margin: '0 0 4px', fontSize: '18px', fontWeight: 600, lineHeight: 1.4 },
      intro: { margin: '0 0 14px', color: 'var(--dsw-alias-label-secondary, #8b93a1)', fontSize: '13px' },
      panel: {
        border: '1px solid var(--dsw-alias-border-l2, #36373b)', borderRadius: '12px', padding: '14px 16px',
        background: 'var(--dsw-alias-bg-layer-3, rgba(127,127,127,0.06))',
      },
      toggleRow: {
        display: 'flex', alignItems: 'center', gap: '14px', padding: '12px 14px', marginBottom: '14px',
        border: '1px solid var(--dsw-alias-border-l2, #36373b)', borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-3, rgba(127,127,127,0.06))',
      },
      toggleText: { flex: '1 1 auto', minWidth: 0 },
      toggleTitle: { fontWeight: 600, fontSize: '14px' },
      rootMobile: { padding: '4px 0 20px' },
      panelMobile: { padding: '12px 12px' },
      toggleRowMobile: { padding: '12px 12px', gap: '10px' },
      diagBox: {
        padding: '10px 14px', marginBottom: '14px', borderRadius: '12px',
        border: '1px solid var(--dsw-alias-border-l2, #36373b)',
        background: 'var(--dsw-alias-bg-layer-3, rgba(127,127,127,0.06))',
      },
      diagTitle: { fontWeight: 600, fontSize: '13px' },
      diagValue: { margin: '4px 0 0', fontSize: '13px', wordBreak: 'break-word' },
      actionsMobile: { flexDirection: 'column', alignItems: 'stretch', gap: '8px' },
      accountRowMobile: { flexDirection: 'column', alignItems: 'stretch', gap: '8px' },
      rowActionsMobile: { width: '100%', flexWrap: 'wrap' },
      btnMobile: { width: '100%', minHeight: '44px' },
      smallBtnMobile: { flex: '1 1 0', minHeight: '44px', fontSize: '13px' },
      closeBtnMobile: { width: '40px', height: '40px', fontSize: '22px' },
      modalTitleMobile: { marginRight: '44px' },
      overlayMobile: { alignItems: 'flex-end', padding: 0 },
      modalMobile: {
        maxWidth: 'none', width: '100%', maxHeight: '92vh', borderRadius: '16px 16px 0 0',
        padding: '20px 16px calc(18px + env(safe-area-inset-bottom, 0px))',
      },
      switchTrack: (enabled, narrow = false) => ({
        position: 'relative', flex: '0 0 auto', width: narrow ? '48px' : '42px', height: narrow ? '28px' : '24px',
        borderRadius: narrow ? '14px' : '12px',
        border: 'none', padding: 0, cursor: 'pointer', background: enabled ? 'var(--dsw-alias-brand-primary, #3b82f6)' : 'var(--dsw-alias-border-l1, #555b66)',
        transition: 'background 0.15s', boxSizing: 'border-box',
      }),
      switchThumb: (enabled, narrow = false) => ({
        position: 'absolute', top: narrow ? '3px' : '3px', left: enabled ? (narrow ? '23px' : '21px') : '3px',
        width: narrow ? '22px' : '18px', height: narrow ? '22px' : '18px',
        borderRadius: '50%', background: '#fff', transition: 'left 0.15s', boxShadow: '0 1px 2px rgba(0,0,0,0.3)', pointerEvents: 'none',
      }),
      statusRow: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '14px' },
      dotOn: { width: '8px', height: '8px', borderRadius: '50%', background: 'var(--dsw-alias-label-success, #3fb950)', flex: '0 0 auto' },
      dotOff: { width: '8px', height: '8px', borderRadius: '50%', border: '1px solid var(--dsw-alias-label-tertiary, #8b93a1)', boxSizing: 'border-box', flex: '0 0 auto' },
      hint: { margin: '4px 0 0', color: 'var(--dsw-alias-label-secondary, #8b93a1)', fontSize: '13px' },
      warn: { margin: '4px 0 0', color: 'var(--dsw-alias-label-warning, #d29922)', fontSize: '13px' },
      error: { margin: '10px 0 0', color: 'var(--dsw-alias-label-error, #f85149)', fontSize: '13px', wordBreak: 'break-word' },
      actions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', marginTop: '14px' },
      accountsTitle: { margin: '0 0 2px', fontSize: '14px', fontWeight: 600 },
      accountRow: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', padding: '10px 0',
        borderTop: '1px solid var(--dsw-alias-border-l2, #36373b)',
      },
      accountInfo: { minWidth: 0, flex: '1 1 auto' },
      accountNameLine: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' },
      accountName: { fontWeight: 600, fontSize: '14px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      badge: { display: 'inline-flex', alignItems: 'center', padding: '1px 7px', borderRadius: '999px', fontSize: '11px', lineHeight: '18px', fontWeight: 500, whiteSpace: 'nowrap' },
      badgeActive: { background: 'var(--dsw-alias-brand-primary, #3b82f6)', color: '#fff' },
      badgeOwn: { border: '1px solid var(--dsw-alias-border-l2, #36373b)', color: 'var(--dsw-alias-label-secondary, #8b93a1)' },
      badgeVault: { border: '1px solid var(--dsw-alias-border-l2, #36373b)', color: 'var(--dsw-alias-label-warning, #d29922)' },
      rowActions: { display: 'flex', alignItems: 'center', gap: '8px', flex: '0 0 auto' },
      smallBtn: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: '30px', padding: '0 10px',
        borderRadius: '8px', border: '1px solid var(--dsw-alias-border-l2, #36373b)', background: 'transparent',
        color: 'var(--dsw-alias-label-primary, inherit)', fontSize: '12px', cursor: 'pointer',
        boxSizing: 'border-box', fontFamily: 'inherit', lineHeight: 1.2,
      },
      btnPrimary: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: '38px', padding: '0 16px',
        borderRadius: '9px', border: '1px solid transparent', background: 'var(--dsw-alias-brand-primary, #3b82f6)',
        color: '#fff', fontSize: '14px', fontWeight: 600, cursor: 'pointer', textDecoration: 'none',
        boxSizing: 'border-box', fontFamily: 'inherit', lineHeight: 1.2,
      },
      btn: {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minHeight: '38px', padding: '0 16px',
        borderRadius: '9px', border: '1px solid var(--dsw-alias-border-l2, #36373b)', background: 'transparent',
        color: 'var(--dsw-alias-label-primary, inherit)', fontSize: '14px', cursor: 'pointer',
        boxSizing: 'border-box', fontFamily: 'inherit', lineHeight: 1.2, textDecoration: 'none',
      },
      overlay: {
        position: 'fixed', inset: 0, zIndex: 10000, background: 'var(--dsw-alias-bg-mask-1, rgba(0,0,0,0.5))',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px', boxSizing: 'border-box',
      },
      modal: {
        position: 'relative', width: '100%', maxWidth: '440px', maxHeight: '86vh', overflowY: 'auto',
        boxSizing: 'border-box', padding: '20px 18px 18px', borderRadius: '14px',
        background: 'var(--dsw-alias-bg-layer-2, #1c1d20)', color: 'var(--dsw-alias-label-primary, #f2f3f5)',
        border: '1px solid var(--dsw-alias-border-l2, #36373b)', boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
        fontSize: '14px', lineHeight: 1.6,
      },
      modalTitle: { margin: '0 24px 10px 0', fontSize: '16px', fontWeight: 600 },
      closeBtn: {
        position: 'absolute', top: '10px', right: '10px', width: '32px', height: '32px', borderRadius: '8px',
        border: 'none', background: 'transparent', color: 'var(--dsw-alias-label-secondary, #8b93a1)', fontSize: '20px',
        lineHeight: 1, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
      },
      linkBox: {
        margin: '12px 0', padding: '10px 12px', borderRadius: '8px', wordBreak: 'break-all',
        background: 'var(--dsw-alias-bg-layer-3, rgba(127,127,127,0.1))',
        border: '1px solid var(--dsw-alias-border-l2, #36373b)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: '12px', lineHeight: 1.5,
        userSelect: 'all', WebkitUserSelect: 'all',
      },
    }

    async function requestJson(url, options) {
      const init = Object.assign({ credentials: 'same-origin' }, options || {})
      const headers = Object.assign({ accept: 'application/json' }, init.headers || {})
      if (init.body !== undefined) headers['content-type'] = 'application/json'
      init.headers = headers
      const response = await fetch(url, init)
      let data = {}
      try {
        const text = await response.text()
        data = text ? JSON.parse(text) : {}
      } catch {
        data = {}
      }
      if (!response.ok) {
        throw new Error((data && data.error) || ('HTTP ' + response.status))
      }
      return data || {}
    }

    function errorMessage(error) {
      return String((error && error.message) || error || '').slice(0, 200)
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

    function lastSearchText(st, t) {
      const last = st && typeof st.lastSearch === 'object' && st.lastSearch ? st.lastSearch : null
      if (!last) return t('lastSearchNone')
      const providerId = String(last.providerId || '').trim().slice(0, 80)
      let label
      switch (last.kind) {
        case 'workbuddy-provider': label = t('lastWorkBuddyProvider', { providerId: providerId || '?' }); break
        case 'workbuddy-native': label = t('lastWorkBuddyNative'); break
        case 'model-route': label = t('lastModelRoute', { providerId: providerId || '?' }); break
        case 'qwen-fallback': label = t('lastQwenFallback'); break
        default: label = t('lastUnknownRoute', { providerId: providerId || String(last.kind || '?') })
      }
      const time = clockTime(last.at)
      return (time ? time + ' · ' : '') + label
    }

    function statusFromResponse(data) {
      return data && data.status && typeof data.status === 'object' ? data.status : data
    }

    function maskAccountId(value) {
      const id = String(value || '')
      if (id.length <= 10) return id
      return '…' + id.slice(-6)
    }

    function WorkBuddyLoginSection(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const [status, setStatus] = useState({ phase: 'loading' })
      const [modal, setModal] = useState({ open: false, phase: 'idle', login: null, error: '' })
      const [notice, setNotice] = useState('')
      const [copied, setCopied] = useState('')
      const [clock, setClock] = useState(Date.now())
      const [busy, setBusy] = useState('')
      const [narrow, setNarrow] = useState(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
        return window.matchMedia('(max-width: 640px)').matches
      })
      const copyTimer = useRef(0)
      const rootRef = useRef(null)

      const refreshStatus = useCallback(async () => {
        try {
          const data = await requestJson(ROUTE, { method: 'GET' })
          setStatus({ phase: 'ready', data: statusFromResponse(data) })
        } catch (error) {
          setStatus({ phase: 'error', error: errorMessage(error) })
        }
      }, [])

      const refreshStatusQuiet = useCallback(async () => {
        try {
          const data = await requestJson(ROUTE, { method: 'GET' })
          setStatus({ phase: 'ready', data: statusFromResponse(data) })
        } catch {
          // Keep the last ready state on a transient failure.
        }
      }, [])

      useEffect(() => {
        refreshStatus()
        return () => {
          if (copyTimer.current) clearTimeout(copyTimer.current)
        }
      }, [refreshStatus])

      // Keep the "last search route" diagnostic fresh while this panel is open.
      useEffect(() => {
        const interval = setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return
          refreshStatusQuiet()
        }, 5000)
        return () => clearInterval(interval)
      }, [refreshStatusQuiet])

      // Responsive layout: narrow phone viewport or a narrow settings pane.
      useEffect(() => {
        const el = rootRef.current
        if (!el) return undefined
        const measure = () => {
          const width = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect().width : el.clientWidth
          const viewportNarrow = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia('(max-width: 640px)').matches
            : false
          setNarrow(viewportNarrow || (width > 0 && width < 560))
        }
        measure()
        if (typeof ResizeObserver === 'function') {
          const observer = new ResizeObserver(measure)
          observer.observe(el)
          return () => observer.disconnect()
        }
        if (typeof window !== 'undefined') {
          window.addEventListener('resize', measure)
          return () => window.removeEventListener('resize', measure)
        }
        return undefined
      }, [])

      // Keep every mounted panel in sync when the sidebar-entry switch changes.
      useEffect(() => {
        const listener = (visible) => {
          setStatus((prev) => (prev.phase === 'ready'
            ? { phase: 'ready', data: Object.assign({}, prev.data, { sidebarVisible: visible }) }
            : prev))
        }
        sidebarState.listeners.add(listener)
        return () => { sidebarState.listeners.delete(listener) }
      }, [])

      // Poll the Host while the sign-in dialog is waiting for the user.
      useEffect(() => {
        if (!modal.open || modal.phase !== 'waiting' || !modal.login) return undefined
        let cancelled = false
        let timer = 0
        const tick = async () => {
          try {
            const data = await requestJson(ROUTE + '?action=poll', {
              method: 'POST',
              body: JSON.stringify({ loginId: modal.login.loginId }),
            })
            if (cancelled) return
            if (data.done) {
              if (data.error) {
                setModal((prev) => Object.assign({}, prev, { phase: 'error', error: String(data.error) }))
              } else {
                setStatus({ phase: 'ready', data: statusFromResponse(data) })
                setModal((prev) => Object.assign({}, prev, { phase: 'done', login: null }))
              }
              return
            }
          } catch {
            // Transient Host/network failure: keep polling until the user cancels.
          }
          if (!cancelled) timer = setTimeout(tick, POLL_MS)
        }
        timer = setTimeout(tick, POLL_MS)
        return () => {
          cancelled = true
          clearTimeout(timer)
        }
      }, [modal.open, modal.phase, modal.login])

      // One-second clock for the "waiting" line.
      useEffect(() => {
        if (!modal.open || modal.phase !== 'waiting') return undefined
        setClock(Date.now())
        const interval = setInterval(() => setClock(Date.now()), 1000)
        return () => clearInterval(interval)
      }, [modal.open, modal.phase])

      // Escape closes the dialog.
      useEffect(() => {
        if (!modal.open) return undefined
        const onKey = (event) => {
          if (event.key === 'Escape') closeModal()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [modal.open])

      function closeModal() {
        setModal({ open: false, phase: 'idle', login: null, error: '' })
        setCopied('')
      }

      async function beginLogin() {
        setNotice('')
        setCopied('')
        setModal({ open: true, phase: 'starting', login: null, error: '' })
        try {
          const data = await requestJson(ROUTE + '?action=start', { method: 'POST', body: JSON.stringify({ region: 'cn' }) })
          setModal({
            open: true, phase: 'waiting',
            login: { loginId: data.loginId, authUrl: data.authUrl, startedAt: Date.now() },
            error: '',
          })
        } catch (error) {
          setModal({ open: true, phase: 'error', login: null, error: errorMessage(error) })
        }
      }

      async function copyLink() {
        if (!modal.login || !modal.login.authUrl) return
        try {
          await navigator.clipboard.writeText(modal.login.authUrl)
          setCopied('ok')
        } catch {
          setCopied('failed')
        }
      }

      async function postAction(action, body, busyKey, failureKey) {
        setNotice('')
        if (busyKey) setBusy(busyKey)
        try {
          const data = await requestJson(ROUTE + '?action=' + action, { method: 'POST', body: JSON.stringify(body || {}) })
          setStatus({ phase: 'ready', data: statusFromResponse(data) })
          return true
        } catch (error) {
          setNotice(t(failureKey, { message: errorMessage(error) }))
          return false
        } finally {
          if (busyKey) setBusy('')
        }
      }

      async function toggleWorkBuddy() {
        const st = status.phase === 'ready' ? status.data : null
        if (!st || busy) return
        const next = st.workbuddyEnabled === false
        await postAction('toggle', { enabled: next }, 'toggle', 'toggleFailed')
      }

      async function toggleSidebarEntry() {
        const st = status.phase === 'ready' ? status.data : null
        if (!st || busy) return
        const next = st.sidebarVisible === false
        setNotice('')
        setBusy('sidebar')
        try {
          const data = await requestJson(ROUTE + '?action=sidebar', {
            method: 'POST', body: JSON.stringify({ enabled: next }),
          })
          const nextStatus = statusFromResponse(data)
          setStatus({ phase: 'ready', data: nextStatus })
          publishSidebarVisibility(nextStatus.sidebarVisible !== false)
        } catch (error) {
          setNotice(t('sidebarFailed', { message: errorMessage(error) }))
        } finally {
          setBusy('')
        }
      }

      async function switchAccount(key) {
        if (busy) return
        await postAction('switch', { key }, 'switch:' + key, 'switchFailed')
      }

      async function removeAccount(key) {
        if (busy) return
        await postAction('remove', { key }, 'remove:' + key, 'removeFailed')
      }

      async function logoutCurrent() {
        if (busy) return
        const ok = await postAction('logout', {}, 'logout', 'logoutFailed')
        if (ok) closeModal()
      }

      const st = status.phase === 'ready' ? status.data : null
      const allAccounts = st && Array.isArray(st.accounts) ? st.accounts : []
      const readOnlyAccounts = allAccounts.filter((a) => a.source !== 'plugin')
      // Prefer accounts saved by a WorkBuddy plugin. When any exist, show only
      // them; this plugin's own accounts stay saved as hidden fallbacks.
      const accounts = readOnlyAccounts.length > 0 ? readOnlyAccounts : allAccounts
      const active = accounts.find((a) => a.active) || null
      const isEnabled = !st || st.workbuddyEnabled !== false
      const sidebarVisible = !st || st.sidebarVisible !== false
      const regionLabel = (region) => (region === 'global' ? t('regionGlobal') : t('regionCn'))
      const hasVault = readOnlyAccounts.length > 0
      const hasOwnAccounts = accounts.some((a) => a.source === 'plugin')
      const compact = narrow
      const btnStyle = compact ? Object.assign({}, styles.btn, styles.btnMobile) : styles.btn
      const btnPrimaryStyle = compact ? Object.assign({}, styles.btnPrimary, styles.btnMobile) : styles.btnPrimary
      const smallBtnStyle = compact ? Object.assign({}, styles.smallBtn, styles.smallBtnMobile) : styles.smallBtn
      const actionsStyle = compact ? Object.assign({}, styles.actions, styles.actionsMobile) : styles.actions
      const accountRowStyle = compact ? Object.assign({}, styles.accountRow, styles.accountRowMobile) : styles.accountRow
      const rowActionsStyle = compact ? Object.assign({}, styles.rowActions, styles.rowActionsMobile) : styles.rowActions
      const toggleRowStyle = compact ? Object.assign({}, styles.toggleRow, styles.toggleRowMobile) : styles.toggleRow
      const panelStyle = compact ? Object.assign({}, styles.panel, styles.panelMobile) : styles.panel
      const rootStyle = compact ? Object.assign({}, styles.root, styles.rootMobile) : styles.root
      const modalStyle = compact ? Object.assign({}, styles.modal, styles.modalMobile) : styles.modal
      const overlayStyle = compact ? Object.assign({}, styles.overlay, styles.overlayMobile) : styles.overlay
      const closeBtnStyle = compact ? Object.assign({}, styles.closeBtn, styles.closeBtnMobile) : styles.closeBtn
      const modalTitleStyle = compact ? Object.assign({}, styles.modalTitle, styles.modalTitleMobile) : styles.modalTitle

      const children = [
        e('h2', { key: 'title', style: styles.title }, t('title')),
        e('p', { key: 'intro', style: styles.intro }, t('intro')),
      ]

      if (status.phase === 'loading') {
        children.push(e('p', { key: 'loading', style: styles.hint }, t('checking')))
      } else if (status.phase === 'error') {
        children.push(e('p', { key: 'status-error', style: styles.error }, t('statusError', { message: status.error })))
        children.push(e('div', { key: 'retry-row', style: actionsStyle },
          e('button', { type: 'button', style: btnStyle, onClick: refreshStatus }, t('retry')),
        ))
      } else {
        // Show/hide the "WorkBuddy 登录" entry in the Settings sidebar.
        children.push(e('div', { key: 'sidebar-toggle', style: toggleRowStyle },
          e('div', { style: styles.toggleText },
            e('div', { style: styles.toggleTitle }, t('sidebarToggleTitle')),
            e('p', { style: styles.hint }, t('sidebarToggleHint')),
          ),
          e('button', {
            type: 'button', role: 'switch', 'aria-checked': sidebarVisible, 'aria-label': t('sidebarToggleTitle'),
            disabled: busy === 'sidebar', onClick: toggleSidebarEntry,
            style: Object.assign({}, styles.switchTrack(sidebarVisible, narrow), busy === 'sidebar' ? { opacity: 0.6 } : null),
          }, e('span', { style: styles.switchThumb(sidebarVisible, narrow) })),
        ))

        // Master switch: prefer WorkBuddy search or not.
        children.push(e('div', { key: 'toggle', style: toggleRowStyle },
          e('div', { style: styles.toggleText },
            e('div', { style: styles.toggleTitle }, t('toggleTitle')),
            e('p', { style: styles.hint }, t('toggleHint')),
          ),
          e('button', {
            type: 'button', role: 'switch', 'aria-checked': isEnabled, 'aria-label': t('toggleTitle'),
            disabled: busy === 'toggle', onClick: toggleWorkBuddy,
            style: Object.assign({}, styles.switchTrack(isEnabled, narrow), busy === 'toggle' ? { opacity: 0.6 } : null),
          }, e('span', { style: styles.switchThumb(isEnabled, narrow) })),
        ))

        // Last search route diagnostic (desktop Web settings).
        children.push(e('div', { key: 'last-search', style: styles.diagBox },
          e('div', { style: styles.diagTitle }, t('lastSearchTitle')),
          e('p', { style: styles.diagValue }, lastSearchText(st, t)),
          e('p', { style: styles.hint }, t('lastSearchNote')),
        ))

        // Account list panel.
        const lines = []
        if (accounts.length === 0) {
          lines.push(e('div', { key: 'none-row', style: styles.statusRow },
            e('span', { style: styles.dotOff }),
            e('span', null, t('notLoggedIn')),
          ))
          lines.push(e('p', { key: 'none-hint', style: styles.hint }, t('accountsEmpty')))
        } else {
          lines.push(e('div', { key: 'accounts-title', style: styles.accountsTitle }, t('accountsTitle', { count: accounts.length })))
          accounts.forEach((account, index) => {
            const expMs = expiresMs(account.expiresAt)
            const expired = expMs > 0 && expMs <= Date.now()
            const meta = [regionLabel(account.region), maskAccountId(account.accountId)].filter(Boolean).join(' · ')
            let expiryText = ''
            if (expired) expiryText = t('expired')
            else if (expMs > 0) {
              let timeText = ''
              try { timeText = new Date(expMs).toLocaleString() } catch { timeText = new Date(expMs).toISOString() }
              expiryText = t('expires', { time: timeText })
            }
            const rowActions = []
            if (!account.active) {
              rowActions.push(e('button', {
                key: 'use', type: 'button', style: smallBtnStyle, disabled: !!busy,
                onClick: () => switchAccount(account.key),
              }, busy === 'switch:' + account.key ? '…' : t('useAccount')))
            }
            if (account.source === 'plugin' && !account.active) {
              rowActions.push(e('button', {
                key: 'delete', type: 'button', style: smallBtnStyle, disabled: !!busy,
                onClick: () => removeAccount(account.key),
              }, busy === 'remove:' + account.key ? '…' : t('deleteAccount')))
            }
            lines.push(e('div', { key: account.key || index, style: Object.assign({}, accountRowStyle, index === 0 ? { borderTop: 'none' } : null) },
              e('div', { style: styles.accountInfo },
                e('div', { style: styles.accountNameLine },
                  e('span', { style: styles.accountName }, account.nickname || account.accountId || t('unnamedAccount')),
                  account.active ? e('span', { style: Object.assign({}, styles.badge, styles.badgeActive) }, t('activeBadge')) : null,
                  e('span', {
                    style: Object.assign({}, styles.badge, account.source === 'plugin' ? styles.badgeOwn : styles.badgeVault),
                  }, account.source === 'plugin' ? t('sourcePlugin') : t('sourceWorkBuddyPlugin')),
                ),
                e('p', { style: styles.hint }, meta),
                expiryText ? e('p', { style: expired ? styles.warn : styles.hint }, expiryText) : null,
              ),
              rowActions.length > 0 ? e('div', { style: rowActionsStyle }, rowActions) : null,
            ))
          })
          if (hasVault) lines.push(e('p', { key: 'vault-note', style: styles.hint }, t('vaultNote')))
          if (active && active.source !== 'plugin') lines.push(e('p', { key: 'vault-active', style: styles.warn }, t('vaultActiveHint')))
        }
        children.push(e('div', { key: 'panel', style: panelStyle }, lines))

        // Global actions: add account / sign out the active owned account.
        const actions = []
        actions.push(e('button', {
          key: 'login', type: 'button', style: hasOwnAccounts ? btnStyle : btnPrimaryStyle,
          onClick: beginLogin,
        }, hasOwnAccounts ? t('addAccount') : t('loginBtn')))
        if (active && active.source === 'plugin') {
          actions.push(e('button', {
            key: 'logout', type: 'button', style: btnStyle, disabled: busy === 'logout',
            onClick: logoutCurrent,
          }, busy === 'logout' ? '…' : t('logoutBtn')))
        }
        children.push(e('div', { key: 'actions', style: actionsStyle }, actions))
        if (notice) children.push(e('p', { key: 'notice', style: styles.error }, notice))
      }

      const page = e('div', { ref: rootRef, style: rootStyle }, children)

      if (!modal.open) return page

      let modalBody
      if (modal.phase === 'starting') {
        modalBody = [
          e('h3', { key: 't', style: modalTitleStyle }, t('waitingTitle')),
          e('p', { key: 'starting', style: styles.hint }, t('starting')),
        ]
      } else if (modal.phase === 'waiting' && modal.login) {
        const elapsed = Math.max(0, Math.floor((clock - modal.login.startedAt) / 1000))
        modalBody = [
          e('h3', { key: 't', style: modalTitleStyle }, t('waitingTitle')),
          e('p', { key: 'hint', style: styles.hint }, t('waitingHint')),
          e('a', {
            key: 'open', href: modal.login.authUrl, target: '_blank', rel: 'noopener noreferrer',
            style: Object.assign({}, btnPrimaryStyle, { marginTop: '14px' }),
          }, t('openLogin')),
          e('div', { key: 'link', style: styles.linkBox }, modal.login.authUrl),
          e('div', { key: 'row', style: actionsStyle },
            e('button', { type: 'button', style: btnStyle, onClick: copyLink }, copied === 'ok' ? t('copied') : t('copyLink')),
            e('button', { type: 'button', style: btnStyle, onClick: closeModal }, t('cancel')),
          ),
          copied === 'failed' ? e('p', { key: 'copy-failed', style: styles.warn }, t('copyFailed')) : null,
          e('p', { key: 'waiting', style: styles.hint }, t('waitingStatus', { seconds: elapsed })),
          e('p', { key: 'link-hint', style: styles.hint }, t('linkHint')),
        ]
      } else if (modal.phase === 'done') {
        modalBody = [
          e('h3', { key: 't', style: modalTitleStyle }, t('doneTitle')),
          e('p', { key: 'hint', style: styles.hint }, t('doneHint')),
          e('div', { key: 'row', style: actionsStyle },
            e('button', { type: 'button', style: btnPrimaryStyle, onClick: closeModal }, t('finish')),
          ),
        ]
      } else {
        modalBody = [
          e('h3', { key: 't', style: modalTitleStyle }, t('waitingTitle')),
          e('p', { key: 'error', style: styles.error }, t('failure', { message: modal.error || 'unknown error' })),
          e('div', { key: 'row', style: actionsStyle },
            e('button', { type: 'button', style: btnPrimaryStyle, onClick: beginLogin }, t('retry')),
            e('button', { type: 'button', style: btnStyle, onClick: closeModal }, t('close')),
          ),
        ]
      }

      const overlay = e('div', {
        style: overlayStyle,
        role: 'presentation',
        onClick: (event) => { if (event.target === event.currentTarget) closeModal() },
      }, e('div', {
        style: modalStyle, role: 'dialog', 'aria-modal': 'true', 'aria-label': t('title'),
      },
        e('button', { type: 'button', style: closeBtnStyle, 'aria-label': t('close'), onClick: closeModal }, '×'),
        modalBody.filter(Boolean),
      ))

      return e(React.Fragment, null, page, overlay)
    }

    function SignInIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return e('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
        style: { display: 'block', opacity: props?.active === false ? 0.75 : 1 },
      },
        e('path', { d: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4' }),
        e('path', { d: 'M10 17l5-5-5-5' }),
        e('path', { d: 'M15 12H3' }),
      )
    }

    function apply(ctx) {
      try {
        ctx.effect(() => ctx.locale.register(NAMESPACE, { zh, en }), 'dsh-qwen-search: settings copy')
        const t = ctx.locale.bind(NAMESPACE)

        // Settings sidebar entry, registered/disposed dynamically so the
        // "show in sidebar" switch can hide it without a reload.
        const sidebarEntries = { dispose: null, disposeIcon: null, applied: null }
        const applySidebarVisibility = (visible) => {
          const wanted = visible !== false
          if (sidebarEntries.applied === wanted) return
          sidebarEntries.applied = wanted
          if (wanted) {
            sidebarEntries.dispose = ctx.slots.inject('settings.section', () => ctx.slots.register({
              name: 'settings.section',
              id: SECTION_ID,
              order: 36,
              label: () => t('nav.label'),
              locale: NAMESPACE,
              inject: () => ({ t }),
            }, WorkBuddyLoginSection))
            try {
              sidebarEntries.disposeIcon = ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
                name: 'settings.section.icon',
                id: SECTION_ID,
                locale: NAMESPACE,
              }, SignInIcon))
            } catch {
              sidebarEntries.disposeIcon = null
            }
          } else {
            try { if (typeof sidebarEntries.disposeIcon === 'function') sidebarEntries.disposeIcon() } catch {}
            try { if (typeof sidebarEntries.dispose === 'function') sidebarEntries.dispose() } catch {}
            sidebarEntries.disposeIcon = null
            sidebarEntries.dispose = null
          }
        }
        ctx.effect(() => {
          const listener = (visible) => applySidebarVisibility(visible)
          sidebarState.listeners.add(listener)
          return () => {
            sidebarState.listeners.delete(listener)
            try { if (typeof sidebarEntries.disposeIcon === 'function') sidebarEntries.disposeIcon() } catch {}
            try { if (typeof sidebarEntries.dispose === 'function') sidebarEntries.dispose() } catch {}
            sidebarEntries.disposeIcon = null
            sidebarEntries.dispose = null
            sidebarEntries.applied = null
          }
        }, 'dsh-qwen-search: sidebar entry visibility')
        // Default to shown; then apply the saved preference from the Host.
        applySidebarVisibility(sidebarState.visible)
        requestJson(ROUTE, { method: 'GET' }).then((data) => {
          const status = statusFromResponse(data)
          const visible = status.sidebarVisible !== false
          sidebarState.visible = visible
          applySidebarVisibility(visible)
        }).catch(() => {
          // Host route unreachable: keep the entry shown.
        })

        // The plugin's own Settings tab on its Plugins page (bundle page).
        const BundleSettingsEntry = (props) => {
          const subject = props && props.subject
          if (!subject || subject.kind !== 'bundle' || !subject.pkg || subject.pkg.name !== PACKAGE_NAME) return null
          return e(WorkBuddyLoginSection, { t })
        }
        ctx.slots.inject('plugins.bundle.settings', () => ctx.slots.register({
          name: 'plugins.bundle.settings',
          id: SECTION_ID,
          order: 36,
          locale: NAMESPACE,
        }, BundleSettingsEntry))
      } catch (error) {
        console.error('[dsh-qwen-search] settings section failed to register:', error)
      }
    }

    return { name: 'dsh-qwen-search', inject: ['slots', 'locale'], apply }
  },
})
