import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createDshGoNativePanel,
  ensureOwnRouterSelected,
} from '../dshgo-native.js'
import {
  saveWorkBuddyAccount,
  workBuddySearchEnabled,
  listWorkBuddyAccounts,
} from '../workbuddy-login-core.js'
import { readWorkBuddyTokens, workBuddyLoginStatus } from '../index.js'

const root = mkdtempSync(join(tmpdir(), 'dsh-qwen-search-dshgo-'))
const env = { DSH_HOME: root, DSH_WORKBUDDY_VAULT_DIR: join(root, 'vault') }

function makeWebSettings({ provider = 'dsh-connect-workbuddy-search', conflictOnce = false, missing = false } = {}) {
  const row = missing ? null : {
    ns: 'web', revision: 2, value: { searchProvider: provider }, user: { searchProvider: provider },
  }
  let conflictsLeft = conflictOnce ? 1 : 0
  const mutated = []
  return {
    row,
    mutated,
    describe() { return row ? [row] : [] },
    async mutate(ns, ops, revision) {
      assert.equal(ns, 'web')
      if (!row) throw new Error('not found')
      if (conflictsLeft > 0) {
        conflictsLeft -= 1
        row.revision += 1
        const error = new Error('conflict')
        error.code = 'SETTINGS_CONFLICT'
        throw error
      }
      if (revision !== row.revision) {
        const error = new Error('conflict')
        error.code = 'SETTINGS_CONFLICT'
        throw error
      }
      mutated.push(ops)
      for (const op of ops) {
        if (op.op === 'set') {
          if (op.path.length === 1) row.value[op.path[0]] = op.value
          else if (op.path.length === 2) {
            if (!row.value[op.path[0]] || typeof row.value[op.path[0]] !== 'object') row.value[op.path[0]] = {}
            row.value[op.path[0]][op.path[1]] = op.value
          }
        }
      }
      row.revision += 1
    },
  }
}

// --- Router restoration -------------------------------------------------------
let settings = makeWebSettings()
let result = await ensureOwnRouterSelected(settings)
assert.equal(result.changed, true)
assert.equal(result.reason, 'router-selected')
assert.equal(settings.row.value.searchProvider, 'dsh-qwen-websearch-auto')
assert.deepEqual(settings.mutated[0], [{ op: 'set', path: ['searchProvider'], value: 'dsh-qwen-websearch-auto' }])
assert.equal((await ensureOwnRouterSelected(settings)).reason, 'not-taken-over')

settings = makeWebSettings({ provider: 'deepseek-official' })
assert.equal((await ensureOwnRouterSelected(settings)).reason, 'not-taken-over')
assert.equal(settings.mutated.length, 0)

settings = makeWebSettings({ conflictOnce: true })
result = await ensureOwnRouterSelected(settings)
assert.equal(result.changed, true)
assert.equal(settings.row.value.searchProvider, 'dsh-qwen-websearch-auto')
assert.equal(settings.mutated.length, 1)

assert.equal((await ensureOwnRouterSelected(makeWebSettings({ missing: true }))).reason, 'not-found')
assert.equal((await ensureOwnRouterSelected(null)).reason, 'settings-unavailable')

// Both desktop and DSH Go WorkBuddy provider ids are treated as a takeover.
settings = makeWebSettings({ provider: 'dsh-go-workbuddy-search' })
result = await ensureOwnRouterSelected(settings)
assert.equal(result.changed, true)
assert.equal(settings.row.value.searchProvider, 'dsh-qwen-websearch-auto')
settings = makeWebSettings({ provider: 'dsh-other-workbuddy-search' })
assert.equal((await ensureOwnRouterSelected(settings)).changed, true)

// --- Native panel: own accounts, switching, deleting, logout, toggle ----------
const credential = (accountId, nickname) => ({
  version: 1, region: 'cn', base: 'https://www.codebuddy.cn', accountId, nickname,
  accessToken: `tok-${accountId}-${'a'.repeat(40)}`, refreshToken: 'r',
  expiresAt: Date.now() + 3600000, savedAt: Date.now(),
})
saveWorkBuddyAccount(credential('own-1', '我的账号'), env)
saveWorkBuddyAccount(credential('own-2', '第二账号'), env)

let routerEnsureCalls = 0
let controller = createDshGoNativePanel({
  env,
  getStatus: () => workBuddyLoginStatus(env),
  ensureRouterSelected: async () => { routerEnsureCalls += 1; return { changed: false } },
})

let patch = controller.buildPatch(true)
assert.match(patch.loginText, /已登录（2 个账号）/)
assert.match(patch.searchText, /已开启/)
assert.match(patch.accountText, /第二账号/)
assert.match(patch.accountText, /本插件/)
assert.equal(patch.accountItems.length, 2)
assert.equal(patch.accountItems.find((item) => item.trailing === '当前').title, '第二账号')
assert.ok(patch.accountItems.find((item) => item.title === '我的账号').action)
assert.deepEqual(patch.actions.map((a) => a.action), ['login', 'toggle-search', 'logout', 'refresh'])
assert.equal(patch.actions[0].label, '添加账号')
assert.equal(patch.deleteActions.length, 1)
assert.match(patch.deleteActions[0].label, /删除：我的账号/)

const view = controller.panel.view({}, { locale: 'zh-CN' })
assert.equal(view.type, 'stack')
assert.equal(view.title, 'Qwen 联网搜索')
assert.ok(JSON.stringify(view).includes('"$":"data.accountItems"'))
assert.ok(JSON.stringify(view).includes('"$":"data.actions"'))
const emitted = []
const cleanup = controller.panel.data({}, (value) => emitted.push(value), { locale: 'zh-CN' })
cleanup()
assert.equal(emitted.length, 1)
assert.equal(emitted[0].accountItems.length, 2)

// Switch account.
let actionResult = await controller.panel.actions['switch-account']({}, {
  locale: 'zh-CN', value: { key: 'own:cn:own-1' },
})
assert.equal(actionResult.refresh, true)
assert.equal(listWorkBuddyAccounts(env).find((a) => a.active).key, 'own:cn:own-1')
assert.ok(routerEnsureCalls >= 1)

// Delete another owned account: first tap arms, second tap deletes.
actionResult = await controller.panel.actions['delete-account']({}, {
  locale: 'zh-CN', value: { key: 'own:cn:own-2' },
})
assert.match(actionResult.toast, /再点一次/)
assert.equal(listWorkBuddyAccounts(env).filter((a) => a.source === 'plugin').length, 2)
patch = controller.buildPatch(true)
assert.match(patch.deleteActions[0].label, /确认删除：第二账号/)
actionResult = await controller.panel.actions['delete-account']({}, {
  locale: 'zh-CN', value: { key: 'own:cn:own-2' },
})
assert.match(actionResult.toast, /已删除/)
assert.equal(listWorkBuddyAccounts(env).filter((a) => a.source === 'plugin').length, 1)

// Toggle this plugin's WorkBuddy search switch.
assert.equal(workBuddySearchEnabled(env), true)
actionResult = await controller.panel.actions['toggle-search']({}, { locale: 'zh-CN' })
assert.match(actionResult.toast, /已关闭/)
assert.equal(workBuddySearchEnabled(env), false)
patch = controller.buildPatch(true)
assert.match(patch.searchText, /已关闭/)
assert.equal(patch.hintTone, 'warn')
actionResult = await controller.panel.actions['toggle-search']({}, { locale: 'zh-CN' })
assert.match(actionResult.toast, /已开启/)
assert.equal(workBuddySearchEnabled(env), true)

// Sign out the active owned account (removes it).
const remainingBefore = listWorkBuddyAccounts(env).filter((a) => a.source === 'plugin').length
assert.equal(remainingBefore, 1)
actionResult = await controller.panel.actions.logout({}, { locale: 'zh-CN' })
assert.match(actionResult.toast, /已退出/)
assert.equal(listWorkBuddyAccounts(env).filter((a) => a.source === 'plugin').length, 0)

// --- Read-only WorkBuddy-plugin account: show it, but offer own login --------
controller = createDshGoNativePanel({
  env,
  getStatus: () => ({
    workbuddyEnabled: true,
    accounts: [{ key: 'vault:cn:v1', source: 'workbuddy-plugin', region: 'cn', accountId: 'v1', nickname: '鬼画符', active: true, expiresAt: 0 }],
  }),
})
patch = controller.buildPatch(true)
assert.deepEqual(patch.actions.map((a) => a.action), ['login', 'toggle-search', 'refresh'])
assert.equal(patch.actions[0].label, '登录 WorkBuddy')
assert.match(patch.loginText, /已登录（1 个账号）/)
assert.equal(patch.accountText, '当前账号：鬼画符 · WorkBuddy 插件（只读）')
assert.match(patch.accountText, /WorkBuddy 插件（只读）/)
assert.match(patch.hint, /标有「WorkBuddy 插件」的账号由 WorkBuddy 插件/)
assert.match(patch.hint, /不能在本页删除或退出/)
assert.match(patch.hint, /当前账号来自 WorkBuddy 插件/)
assert.match(patch.hint, /手机上的 WB 面板\/胶囊/)
assert.match(patch.accountItems[0].subtitle, /WorkBuddy 插件（只读）/)
assert.equal(patch.accountItems[0].action, undefined)
assert.equal(patch.deleteActions.length, 0)

// --- No accounts / English / disabled ----------------------------------------
controller = createDshGoNativePanel({
  env,
  getStatus: () => ({ workbuddyEnabled: true, accounts: [] }),
})
patch = controller.buildPatch(false)
assert.match(patch.loginText, /not signed in/)
assert.match(patch.hint, /Sign in to WorkBuddy/)
assert.equal(patch.actions[0].label, 'Sign in to WorkBuddy')
assert.ok(patch.actions.some((a) => a.action === 'toggle-search'))
assert.equal(controller.panel.view({}, { locale: 'en-US' }).title, 'Qwen Web Search')

patch = createDshGoNativePanel({
  env,
  getStatus: () => ({
    workbuddyEnabled: false,
    accounts: [{ key: 'vault:cn:v1', source: 'workbuddy-plugin', region: 'cn', accountId: 'v1', nickname: '鬼画符', active: true, expiresAt: 0 }],
  }),
}).buildPatch(true)
assert.match(patch.searchText, /已关闭/)
assert.equal(patch.hintTone, 'warn')
assert.match(patch.hint, /已关闭/)

// --- Read-only vault account listed alongside owned accounts -----------------
mkdirSync(join(env.DSH_WORKBUDDY_VAULT_DIR, 'cn'), { recursive: true })
writeFileSync(join(env.DSH_WORKBUDDY_VAULT_DIR, 'cn', 'v2.json'), JSON.stringify({
  version: 1, accountId: 'v2', owner: 'plugin',
  auth: { accessToken: `tok-vault-${'b'.repeat(40)}`, expiresAt: Math.floor(Date.now() / 1000) + 3600 },
  account: { uid: 'v2', nickname: '插件账号' },
}))
saveWorkBuddyAccount(credential('own-3', '第三账号'), env)
let mixedAccounts = listWorkBuddyAccounts(env)
assert.equal(mixedAccounts.length, 2)
const mixedActive = mixedAccounts.find((account) => account.active)
assert.equal(mixedActive.key, 'vault:cn:v2')
assert.equal(mixedActive.source, 'workbuddy-plugin')
assert.equal(readWorkBuddyTokens(env)[0].key, 'vault:cn:v2')
patch = createDshGoNativePanel({ env, getStatus: () => workBuddyLoginStatus(env) }).buildPatch(true)
assert.match(patch.loginText, /已登录（1 个账号）/)
assert.match(patch.accountText, /插件账号/)
assert.doesNotMatch(patch.accountText, /第三账号/)
assert.equal(patch.accountItems.length, 1)
assert.equal(patch.accountItems[0].title, '插件账号')
assert.equal(patch.accountItems[0].trailing, '当前')
assert.match(patch.accountItems[0].subtitle, /只读/)
assert.equal(patch.accountItems[0].action, undefined)
assert.deepEqual(patch.actions.map((a) => a.action), ['login', 'toggle-search', 'refresh'])
assert.equal(patch.actions[0].label, '登录 WorkBuddy')
assert.equal(patch.deleteActions.length, 0)
assert.match(patch.hint, /当前账号来自 WorkBuddy 插件/)

// Without any read-only account, the plugin's own saved account shows again.
rmSync(join(env.DSH_WORKBUDDY_VAULT_DIR, 'cn', 'v2.json'))
patch = createDshGoNativePanel({ env, getStatus: () => workBuddyLoginStatus(env) }).buildPatch(true)
assert.match(patch.loginText, /已登录（1 个账号）/)
assert.equal(patch.accountItems.length, 1)
assert.equal(patch.accountItems[0].title, '第三账号')
assert.equal(patch.accountItems[0].trailing, '当前')
assert.match(patch.hint, /搜索使用本插件保存的 WorkBuddy 账号/)

// --- Last search route diagnostic (native panel) ------------------------------
controller = createDshGoNativePanel({
  env,
  getStatus: () => ({
    workbuddyEnabled: true,
    accounts: [],
    lastSearch: { at: Date.UTC(2026, 11, 30, 4, 5, 6), kind: 'workbuddy-provider', providerId: 'dsh-go-workbuddy-search' },
  }),
})
patch = controller.buildPatch(true)
assert.match(patch.lastSearchText, /最近一次搜索：/)
assert.match(patch.lastSearchText, /WorkBuddy 提供方/)
assert.match(patch.lastSearchText, /dsh-go-workbuddy-search/)
assert.match(patch.lastSearchText, /积分搜索/)
assert.ok(JSON.stringify(controller.panel.view({}, { locale: 'zh-CN' })).includes('"$":"data.lastSearchText"'))
patch = createDshGoNativePanel({
  env,
  getStatus: () => ({ workbuddyEnabled: true, accounts: [], lastSearch: { at: Date.now(), kind: 'workbuddy-native' } }),
}).buildPatch(true)
assert.match(patch.lastSearchText, /WorkBuddy 原生桥/)
assert.match(patch.lastSearchText, /不计积分/)
patch = createDshGoNativePanel({
  env,
  getStatus: () => ({ workbuddyEnabled: true, accounts: [] }),
}).buildPatch(false)
assert.match(patch.lastSearchText, /no record yet/)

rmSync(root, { recursive: true, force: true })
console.log('dshgo-native: standalone native panel + own WorkBuddy login controls ok')
