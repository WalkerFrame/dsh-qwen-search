/**
 * Settings page UI for dsh-qwen-search: a "WorkBuddy 登录" section with a
 * graphical sign-in flow (same flow as workbuddy-login.mjs, served by the
 * Host route /plugins/dsh-qwen-search/workbuddy-login).
 */
window.__ModuleLoader__.load({
  id: 'dsh-qwen-search',
  factory(require) {
    const React = require('react')
    const e = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NAMESPACE = 'settings.dsh-qwen-search'
    const SECTION_ID = 'dsh-qwen-search-workbuddy-login'
    const ROUTE = '/plugins/dsh-qwen-search/workbuddy-login'
    const POLL_MS = 2000

    const zh = {
      'nav.label': 'WorkBuddy 登录',
      'title': 'WorkBuddy 登录',
      'intro': '登录 WorkBuddy 后，联网搜索会优先使用 WorkBuddy（快、带摘要），不需要安装 dsh-connect-workbuddy 插件。',
      'checking': '正在检查登录状态…',
      'loggedIn': '已登录',
      'notLoggedIn': '未登录',
      'sourcePlugin': '本插件登录',
      'sourceVault': '使用 WorkBuddy 插件的登录态',
      'regionCn': '国内版',
      'regionGlobal': '国际版',
      'expires': '有效期至 {time}',
      'expired': '登录已过期，请重新登录',
      'loginBtn': '登录 WorkBuddy',
      'reloginBtn': '重新登录',
      'logoutBtn': '退出登录',
      'vaultNote': '当前用的是 WorkBuddy 插件保存的登录态；用本插件登录后会优先使用本插件的凭据。',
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
      'doneHint': '现在联网搜索会优先走 WorkBuddy。',
      'finish': '完成',
      'retry': '重试',
      'close': '关闭',
      'failure': '操作失败：{message}',
      'logoutFailed': '退出登录失败：{message}',
    }
    const en = {
      'nav.label': 'WorkBuddy sign-in',
      'title': 'WorkBuddy sign-in',
      'intro': 'After signing in, web search prefers WorkBuddy (fast, with snippets). The dsh-connect-workbuddy plugin is not required.',
      'checking': 'Checking sign-in status…',
      'loggedIn': 'Signed in',
      'notLoggedIn': 'Not signed in',
      'sourcePlugin': 'signed in in this plugin',
      'sourceVault': 'using the dsh-connect-workbuddy sign-in',
      'regionCn': 'China',
      'regionGlobal': 'Global',
      'expires': 'Expires {time}',
      'expired': 'Sign-in expired; sign in again',
      'loginBtn': 'Sign in to WorkBuddy',
      'reloginBtn': 'Sign in again',
      'logoutBtn': 'Sign out',
      'vaultNote': 'Currently using the credential saved by dsh-connect-workbuddy. A sign-in here takes priority.',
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
      'doneHint': 'Web search now prefers WorkBuddy.',
      'finish': 'Done',
      'retry': 'Retry',
      'close': 'Close',
      'failure': 'Something went wrong: {message}',
      'logoutFailed': 'Sign-out failed: {message}',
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
      statusRow: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 600, fontSize: '14px' },
      dotOn: { width: '8px', height: '8px', borderRadius: '50%', background: 'var(--dsw-alias-label-success, #3fb950)', flex: '0 0 auto' },
      dotOff: { width: '8px', height: '8px', borderRadius: '50%', border: '1px solid var(--dsw-alias-label-tertiary, #8b93a1)', boxSizing: 'border-box', flex: '0 0 auto' },
      hint: { margin: '4px 0 0', color: 'var(--dsw-alias-label-secondary, #8b93a1)', fontSize: '13px' },
      warn: { margin: '4px 0 0', color: 'var(--dsw-alias-label-warning, #d29922)', fontSize: '13px' },
      error: { margin: '10px 0 0', color: 'var(--dsw-alias-label-error, #f85149)', fontSize: '13px', wordBreak: 'break-word' },
      actions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', marginTop: '14px' },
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
      linkBtn: {
        border: 'none', background: 'transparent', padding: 0, margin: 0, cursor: 'pointer',
        color: 'var(--dsw-alias-brand-primary, #4c8bf5)', fontSize: '13px', fontFamily: 'inherit',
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

    function WorkBuddyLoginSection(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const [status, setStatus] = useState({ phase: 'loading' })
      const [modal, setModal] = useState({ open: false, phase: 'idle', login: null, error: '' })
      const [notice, setNotice] = useState('')
      const [copied, setCopied] = useState('')
      const [clock, setClock] = useState(Date.now())
      const copyTimer = useRef(0)

      const refreshStatus = useCallback(async () => {
        try {
          const data = await requestJson(ROUTE, { method: 'GET' })
          setStatus({ phase: 'ready', data })
        } catch (error) {
          setStatus({ phase: 'error', error: errorMessage(error) })
        }
      }, [])

      useEffect(() => {
        refreshStatus()
        return () => {
          if (copyTimer.current) clearTimeout(copyTimer.current)
        }
      }, [refreshStatus])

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
                const account = data.account || {}
                setStatus({
                  phase: 'ready',
                  data: {
                    loggedIn: true, source: 'plugin', region: account.region || 'cn',
                    accountId: account.accountId || '', nickname: account.nickname || '',
                    expiresAt: account.expiresAt || 0,
                  },
                })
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

      async function logout() {
        try {
          const data = await requestJson(ROUTE + '?action=logout', { method: 'POST', body: '{}' })
          setStatus({ phase: 'ready', data: data.status || { loggedIn: false, source: null } })
          setNotice('')
          closeModal()
        } catch (error) {
          setNotice(t('logoutFailed', { message: errorMessage(error) }))
        }
      }

      const st = status.phase === 'ready' ? status.data : null
      const expMs = st && st.loggedIn ? expiresMs(st.expiresAt) : 0
      const expired = expMs > 0 && expMs <= Date.now()
      const regionLabel = st && st.region === 'global' ? t('regionGlobal') : t('regionCn')
      const accountLine = st && st.loggedIn
        ? [st.nickname, regionLabel, st.source === 'plugin' ? t('sourcePlugin') : t('sourceVault')].filter(Boolean).join(' · ')
        : ''

      const children = [
        e('h2', { key: 'title', style: styles.title }, t('title')),
        e('p', { key: 'intro', style: styles.intro }, t('intro')),
      ]

      if (status.phase === 'loading') {
        children.push(e('p', { key: 'loading', style: styles.hint }, t('checking')))
      } else if (status.phase === 'error') {
        children.push(e('p', { key: 'status-error', style: styles.error }, t('statusError', { message: status.error })))
      } else {
        const lines = []
        lines.push(e('div', { key: 'row', style: styles.statusRow },
          e('span', { style: st.loggedIn && !expired ? styles.dotOn : styles.dotOff }),
          e('span', null, st.loggedIn ? t('loggedIn') : t('notLoggedIn')),
        ))
        if (st.loggedIn) {
          lines.push(e('p', { key: 'account', style: styles.hint }, accountLine))
          if (expired) {
            lines.push(e('p', { key: 'expired', style: styles.warn }, t('expired')))
          } else if (expMs > 0) {
            let timeText = ''
            try { timeText = new Date(expMs).toLocaleString() } catch { timeText = new Date(expMs).toISOString() }
            lines.push(e('p', { key: 'expires', style: styles.hint }, t('expires', { time: timeText })))
          }
          if (st.source === 'vault') {
            lines.push(e('p', { key: 'vault-note', style: styles.hint }, t('vaultNote')))
          }
        }
        children.push(e('div', { key: 'panel', style: styles.panel }, lines))
        const actions = []
        if (!st.loggedIn || expired) {
          actions.push(e('button', { key: 'login', type: 'button', style: styles.btnPrimary, onClick: beginLogin }, t('loginBtn')))
        } else {
          actions.push(e('button', { key: 'relogin', type: 'button', style: styles.btn, onClick: beginLogin }, t('reloginBtn')))
          if (st.source === 'plugin') {
            actions.push(e('button', { key: 'logout', type: 'button', style: styles.btn, onClick: logout }, t('logoutBtn')))
          }
        }
        children.push(e('div', { key: 'actions', style: styles.actions }, actions))
        if (notice) children.push(e('p', { key: 'notice', style: styles.error }, notice))
      }

      const page = e('div', { style: styles.root }, children)

      if (!modal.open) return page

      let modalBody
      if (modal.phase === 'starting') {
        modalBody = [
          e('h3', { key: 't', style: styles.modalTitle }, t('waitingTitle')),
          e('p', { key: 'starting', style: styles.hint }, t('starting')),
        ]
      } else if (modal.phase === 'waiting' && modal.login) {
        const elapsed = Math.max(0, Math.floor((clock - modal.login.startedAt) / 1000))
        modalBody = [
          e('h3', { key: 't', style: styles.modalTitle }, t('waitingTitle')),
          e('p', { key: 'hint', style: styles.hint }, t('waitingHint')),
          e('a', {
            key: 'open', href: modal.login.authUrl, target: '_blank', rel: 'noopener noreferrer',
            style: Object.assign({}, styles.btnPrimary, { marginTop: '14px' }),
          }, t('openLogin')),
          e('div', { key: 'link', style: styles.linkBox }, modal.login.authUrl),
          e('div', { key: 'row', style: styles.actions },
            e('button', { type: 'button', style: styles.btn, onClick: copyLink }, copied === 'ok' ? t('copied') : t('copyLink')),
            e('button', { type: 'button', style: styles.btn, onClick: closeModal }, t('cancel')),
          ),
          copied === 'failed' ? e('p', { key: 'copy-failed', style: styles.warn }, t('copyFailed')) : null,
          e('p', { key: 'waiting', style: styles.hint }, t('waitingStatus', { seconds: elapsed })),
          e('p', { key: 'link-hint', style: styles.hint }, t('linkHint')),
        ]
      } else if (modal.phase === 'done') {
        modalBody = [
          e('h3', { key: 't', style: styles.modalTitle }, t('doneTitle')),
          e('p', { key: 'hint', style: styles.hint }, t('doneHint')),
          e('div', { key: 'row', style: styles.actions },
            e('button', { type: 'button', style: styles.btnPrimary, onClick: closeModal }, t('finish')),
          ),
        ]
      } else {
        modalBody = [
          e('h3', { key: 't', style: styles.modalTitle }, t('waitingTitle')),
          e('p', { key: 'error', style: styles.error }, t('failure', { message: modal.error || 'unknown error' })),
          e('div', { key: 'row', style: styles.actions },
            e('button', { type: 'button', style: styles.btnPrimary, onClick: beginLogin }, t('retry')),
            e('button', { type: 'button', style: styles.btn, onClick: closeModal }, t('close')),
          ),
        ]
      }

      const overlay = e('div', {
        style: styles.overlay,
        role: 'presentation',
        onClick: (event) => { if (event.target === event.currentTarget) closeModal() },
      }, e('div', {
        style: styles.modal, role: 'dialog', 'aria-modal': 'true', 'aria-label': t('title'),
      },
        e('button', { type: 'button', style: styles.closeBtn, 'aria-label': t('close'), onClick: closeModal }, '×'),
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
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SECTION_ID,
          order: 36,
          label: () => t('nav.label'),
          locale: NAMESPACE,
          inject: () => ({ t }),
        }, WorkBuddyLoginSection))
        try {
          ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
            name: 'settings.section.icon',
            id: SECTION_ID,
            locale: NAMESPACE,
          }, SignInIcon))
        } catch {
          // Icon is optional.
        }
      } catch (error) {
        console.error('[dsh-qwen-search] settings section failed to register:', error)
      }
    }

    return { name: 'dsh-qwen-search', inject: ['slots', 'locale'], apply }
  },
})
