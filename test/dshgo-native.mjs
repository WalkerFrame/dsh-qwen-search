import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  createDshGoNativePanel,
  ensureWorkBuddyPluginCreditSearch,
  findWorkBuddyPluginSettingsRow,
} from '../dshgo-native.js'
import { setWorkBuddySearchEnabled, workBuddyPluginAutoConfigDone } from '../workbuddy-login-core.js'

const root = mkdtempSync(join(tmpdir(), 'dsh-qwen-search-dshgo-'))
const env = { DSH_HOME: root }

function makeSettings({ webSearch = { enabled: false, agentic: false }, conflictOnce = false, missing = false } = {}) {
  const row = missing ? null : { ns: 'dsh-go-workbuddy', revision: 3, value: { webSearch } }
  let conflictsLeft = conflictOnce ? 1 : 0
  const mutated = []
  return {
    row,
    mutated,
    describe() { return row ? [row] : [] },
    async mutate(ns, ops, revision) {
      assert.equal(ns, 'dsh-go-workbuddy')
      if (!row) throw new Error('not installed')
      mutated.push({ ops, revision })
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
      for (const op of ops) {
        if (op.op !== 'set') continue
        if (op.path.length === 1) {
          row.value[op.path[0]] = op.value
        } else if (op.path.length === 2) {
          const [parent, key] = op.path
          if (!row.value[parent] || typeof row.value[parent] !== 'object') row.value[parent] = {}
          row.value[parent][key] = op.value
        }
      }
      row.revision += 1
    },
  }
}

// 1. Enables dsh-go-workbuddy.webSearch once and reports reasons cleanly.
let settings = makeSettings()
let result = await ensureWorkBuddyPluginCreditSearch(settings, { env })
assert.equal(result.changed, true)
assert.equal(result.reason, 'enabled')
assert.equal(settings.row.value.webSearch.enabled, true)
assert.equal(settings.mutated.length, 1)
assert.deepEqual(settings.mutated[0].ops, [{ op: 'set', path: ['webSearch', 'enabled'], value: true }])
assert.equal(findWorkBuddyPluginSettingsRow(settings)?.ns, 'dsh-go-workbuddy')

result = await ensureWorkBuddyPluginCreditSearch(settings, { env })
assert.equal(result.changed, false)
assert.equal(result.reason, 'already-enabled')
assert.equal(settings.mutated.length, 1)

result = await ensureWorkBuddyPluginCreditSearch(makeSettings({ missing: true }), { env })
assert.equal(result.reason, 'not-installed')
result = await ensureWorkBuddyPluginCreditSearch(null, { env })
assert.equal(result.reason, 'settings-unavailable')

// 2. SETTINGS_CONFLICT is retried with the fresh revision.
settings = makeSettings({ conflictOnce: true })
result = await ensureWorkBuddyPluginCreditSearch(settings, { env })
assert.equal(result.changed, true)
assert.equal(settings.mutated.length, 2)
assert.equal(settings.row.value.webSearch.enabled, true)

// 3. No webSearch object -> sets the whole object.
settings = makeSettings({ webSearch: null })
result = await ensureWorkBuddyPluginCreditSearch(settings, { env })
assert.equal(result.changed, true)
assert.equal(settings.row.value.webSearch.enabled, true)

// 4. Our own WorkBuddy search master switch off: don't touch the other plugin.
const envDisabled = { DSH_HOME: join(root, 'disabled') }
setWorkBuddySearchEnabled(false, envDisabled)
settings = makeSettings()
result = await ensureWorkBuddyPluginCreditSearch(settings, { env: envDisabled })
assert.equal(result.reason, 'disabled-by-user')
assert.equal(settings.mutated.length, 0)

// 5. Failed auto-enable should not mark the one-time marker.
assert.equal(workBuddyPluginAutoConfigDone(env), false)

// 6. Native panel: status, actions, view and data bindings.
const status = {
  workbuddyEnabled: true,
  accounts: [{ key: 'workbuddy-auth:cn:u1', source: 'workbuddy-plugin', nickname: '鬼画符', accountId: 'u1', active: true }],
}
settings = makeSettings()
let controller = createDshGoNativePanel({
  env,
  getSettings: () => settings,
  getStatus: () => status,
  isProviderReady: () => false,
})
let patch = controller.buildPatch(true)
assert.match(patch.statusText, /已登录/)
assert.match(patch.creditText, /未启用/)
assert.match(patch.hint, /dsh-go-workbuddy/)
assert.deepEqual(patch.actions.map((a) => a.action), ['enable-credit', 'refresh'])
assert.equal(patch.actions[0].style, 'primary')

const view = controller.panel.view({}, { locale: 'zh-CN' })
assert.equal(view.type, 'stack')
assert.equal(view.title, 'Qwen 联网搜索')
assert.ok(JSON.stringify(view).includes('"$":"data.statusText"'))
assert.ok(JSON.stringify(view).includes('"$":"data.actions"'))

const emitted = []
const cleanup = controller.panel.data({}, (value) => emitted.push(value), { locale: 'zh-CN' })
cleanup()
assert.equal(emitted.length, 1)
assert.match(emitted[0].statusText, /已登录/)

result = await controller.panel.actions['enable-credit']({}, { locale: 'zh-CN' })
assert.match(result.toast, /正在启用/)
for (let i = 0; i < 30 && !settings.row.value.webSearch.enabled; i++) {
  await new Promise((resolve) => setTimeout(resolve, 10))
}
assert.equal(settings.row.value.webSearch.enabled, true)

// 7. Provider ready: credit search is reported as enabled.
controller = createDshGoNativePanel({
  env,
  getSettings: () => settings,
  getStatus: () => status,
  isProviderReady: () => true,
})
patch = controller.buildPatch(true)
assert.match(patch.creditText, /已启用/)
assert.match(patch.accountText, /鬼画符/)
assert.match(patch.accountText, /WorkBuddy 插件/)
assert.deepEqual(patch.actions.map((a) => a.action), ['refresh'])

// 8. No dsh-go-workbuddy: offer our own browser login instead.
controller = createDshGoNativePanel({
  env,
  getSettings: () => makeSettings({ missing: true }),
  getStatus: () => ({ workbuddyEnabled: true, accounts: [] }),
  isProviderReady: () => false,
})
patch = controller.buildPatch(true)
assert.deepEqual(patch.actions.map((a) => a.action), ['login', 'refresh'])
assert.match(patch.hint, /登录 WorkBuddy/)
assert.match(patch.creditText, /原生桥接/)

// 9. English view/data works too.
const enView = controller.panel.view({}, { locale: 'en-US' })
assert.equal(enView.title, 'Qwen Web Search')
const enPatch = controller.buildPatch(false)
assert.match(enPatch.statusText, /not signed in/)
assert.match(enPatch.actions[0].label, /Sign in/)

// 10. Our WorkBuddy master switch off is surfaced as a warning in the panel.
patch = createDshGoNativePanel({
  env,
  getSettings: () => settings,
  getStatus: () => ({ ...status, workbuddyEnabled: false }),
  isProviderReady: () => true,
}).buildPatch(true)
assert.equal(patch.hintTone, 'warn')
assert.match(patch.hint, /总开关已关闭/)

rmSync(root, { recursive: true, force: true })
console.log('dshgo-native: native panel + WorkBuddy credit-search auto config ok')
