# WorkBuddy-first web search

Adds `web_search` / `web_fetch` to DeepSeek Harness. Search uses **WorkBuddy first**
(fast, structured sources with snippets); when WorkBuddy is unavailable it falls back
by model route to Qwen Token Plan or DeepSeek official search. Page fetch uses Qwen
Token Plan's `web_extractor`.

## What it does

- `dsh-qwen-websearch-auto` (the router, selected by the bundle patch):
  1. WorkBuddy search provider (`dsh-connect-workbuddy-search`) registered and
     available → every model uses WorkBuddy;
  2. otherwise, a **native WorkBuddy bridge** reads the saved sign-in token and calls
     `https://copilot.tencent.com/agenttool/v1/search` directly (no
     `dsh-connect-workbuddy` plugin required);
  3. otherwise falls back by model route: Qwen Token Plan → Qwen, DeepSeek → DeepSeek
     official search, others → Qwen.
- `qwen-token-plan` — Qwen Responses API `web_search`; structured source URLs only
  (page titles fetched best effort), no model summary. Quota exhaustion falls back to
  `deepseek-search-api`.
- `qwen-web-extractor` — `web_fetch` through Qwen `web_extractor`, truncated to
  `maxFetchChars` (default 30000).

## Sign in to WorkBuddy (no `dsh-connect-workbuddy` needed)

The same **WorkBuddy 登录** panel appears in **Settings → WorkBuddy 登录** and in the
plugin's own **Plugins → Qwen 联网搜索 → 设置** tab (mobile and desktop alike). It
offers:

On narrow phone widths the panel adapts automatically: account rows stack, buttons
grow to touch-friendly targets, and the login dialog opens as a bottom sheet.

- **优先使用 WorkBuddy 搜索** master switch: when off, WorkBuddy is not used and
  search falls back by model route; saved accounts are kept.
- **在设置侧栏显示「WorkBuddy 登录」** switch: shows or hides the WorkBuddy sign-in
  entry in the Settings sidebar; it can always be turned back on from the plugin's
  own Settings tab.
- **登录 WorkBuddy / 添加账号**: opens the browser authorization URL and polls until
  the sign-in completes; the account is saved and made active.
- Account list with active marker and source; **使用** switches the active account;
  **删除** removes a non-active plugin-owned account; **退出登录** signs out the
  active plugin-owned account (another saved account becomes active if one exists).
- Accounts saved by `dsh-connect-workbuddy` in `$DSH_HOME/workbuddy-vault` are listed
  read-only, marked **WorkBuddy 插件**; sign them out in **Settings → WorkBuddy**.
- **`dsh-go-workbuddy` compatibility on DSH Go**: after signing in there, this
  plugin reads the login state from `$DSH_HOME/.workbuddy-auth.cn.json` /
  `.global.json` (listed read-only as **WorkBuddy 插件**) and still prefers the
  `dsh-connect-workbuddy-search` provider when that plugin registers it.
- **DSH Go native panel**: a **Qwen 联网搜索** native card appears under
  「全部功能」. It shows WorkBuddy sign-in/search status and can start this
  plugin's WorkBuddy browser login or enable WorkBuddy credit search. When
  `dsh-go-workbuddy` is installed, the first start enables its
  `webSearch.enabled` once (a marker prevents overriding a later manual off),
  registering `dsh-connect-workbuddy-search` so searches use its WorkBuddy
  credit accounting rather than the native bridge.

Plugin-owned accounts live in `$DSH_HOME/dsh-qwen-search/workbuddy-accounts.json`
(mode 0600); `workbuddy-auth.json` is kept as a mirror of the active account. The
master switch lives in `$DSH_HOME/dsh-qwen-search/settings.json`.

On a headless host, run `node node_modules/dsh-qwen-search/workbuddy-login.mjs`
(options: `--region cn|global`, `--no-open`, `--start-only`).

## Install

```bash
dsh plugin --profile <your-profile> add dsh-qwen-search
```

Or search for `dsh-qwen-search` in the plugin market / **Add plugin**.

## Configure

- The bundle patch sets `web.searchProvider: dsh-qwen-websearch-auto` and
  `fetchProvider: qwen-web-extractor`.
- If the WorkBuddy plugin's own web search is on, it may take over
  `web.searchProvider` at startup; set it back to `dsh-qwen-websearch-auto` to use
  this router (WorkBuddy stays first).
- Qwen key: `QWEN_TOKEN_PLAN_CN_API_KEY` (or `QWEN_TOKEN_PLAN_API_KEY`, etc.).
- Optional: `maxFetchChars`, `enrichTitles`, `fallbackProvider`.

## Limitations

- Qwen `web_search` returns URLs only (titles are read back from the page, so some
  sites have none) and no snippet; it is slow (about 10–20 seconds).
- WorkBuddy sign-in credentials expire; sign in again on the settings page (or
  rerun the script) when that happens. There is no automatic refresh.
