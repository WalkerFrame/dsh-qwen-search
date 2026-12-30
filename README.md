# dsh-qwen-search

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Community fork of [Archerkattri/dsh-qwen-websearch](https://github.com/Archerkattri/dsh-qwen-websearch)
with automatic quota fallback. Published on npm as `dsh-qwen-search`.

Web search and page fetch for **DeepSeek Harness (dsh)**. The search router prefers
**WorkBuddy** search whenever the WorkBuddy plugin's provider is registered and
available (on every model route); otherwise it falls back to Qwen Token Plan or
DeepSeek official search by the current model route. Page fetch uses Qwen Token Plan's
`web_extractor`.

It registers three providers:

- `qwen-token-plan` — Qwen native web search (Responses API + built-in `web_search`).
  `web_search` returns **structured sources only**: the search call's source URLs
  (page titles are fetched best-effort from each page), and Qwen's model answer
  text is intentionally dropped instead of being returned as a summary.
- `dsh-qwen-websearch-auto` — the **router** (selected in the bundle patch).
  **WorkBuddy (`dsh-connect-workbuddy-search`) is the highest priority**: when that
  provider is registered and `available()` it gets every search regardless of the model
  route (it is read from `ctx.web.searchProviders`, so the WorkBuddy plugin must have
  its own `webSearch.enabled` on to register it). If WorkBuddy is missing or
  unavailable, the search dispatches by the current model route (`request.llmProvider`):
  `qwen-token-plan*` → Qwen, `deepseek-official` / `deepseek-account` → `deepseek-official`,
  other `deepseek*` → `deepseek-search-api`, unknown → Qwen. A missing/unavailable target
  provider falls back to Qwen.
  If the WorkBuddy plugin is not installed on the host, the router uses a **native
  WorkBuddy bridge**: it reads the access token from the WorkBuddy credential vault
  (`$DSH_HOME/workbuddy-vault/<region>/<accountId>.json`, normally written by
  `dsh-connect-workbuddy`) or its per-region copies
  (`$DSH_HOME/.workbuddy-auth.<region>.json`, written by `dsh-go-workbuddy` on
  DSH Go) and calls `https://copilot.tencent.com/agenttool/v1/search`
  directly with `Authorization: Bearer <accessToken>`. Copy that vault file (or point
  `DSH_WORKBUDDY_VAULT_DIR` at its directory) to use WorkBuddy search on a host where
  `dsh-connect-workbuddy` is not installed.

  **Signing in without `dsh-connect-workbuddy`:** the same **WorkBuddy 登录** panel
  appears in two places — **Settings → WorkBuddy 登录** and the plugin's own
  **Plugins → Qwen 联网搜索 → 设置** tab. It has a **优先使用 WorkBuddy 搜索** master
  switch (off = skip WorkBuddy and fall back by model route), a **在设置侧栏显示
  「WorkBuddy 登录」** switch that shows or hides the Settings-sidebar entry,
  **登录 WorkBuddy** /
  **添加账号**, the account list, **使用** (switch the active account), **删除**, and
  **退出登录** (signs out the active account; another saved account becomes active).
  The login dialog opens the browser authorization URL and polls automatically; the
  same page works on DSH mobile. Accounts saved here live in
  `$DSH_HOME/dsh-qwen-search/workbuddy-accounts.json` (mode 0600, with
  `workbuddy-auth.json` kept as a mirror of the active account). Accounts saved by
  `dsh-connect-workbuddy` in `$DSH_HOME/workbuddy-vault`, and the
  `$DSH_HOME/.workbuddy-auth.<region>.json` copies written by `dsh-go-workbuddy`
  on DSH Go, are also listed, marked **WorkBuddy 插件** and read-only; sign those
  out in **Settings → WorkBuddy** (or the WB panel/capsule on the phone). On
  DSH Go, signing in once in `dsh-go-workbuddy` is enough for this plugin too.

  On a headless host (or from a terminal) the same flow is available as a script:

  ```bash
  node node_modules/dsh-qwen-search/workbuddy-login.mjs
  ```

  It opens (or prints) the same browser authorization URL and adds the account to
  the same account list.
  Options: `--region cn|global`, `--base URL`, `--no-open`, `--start-only`.
- `qwen-web-extractor` — `web_fetch` via Qwen Responses API `web_search` + `web_extractor`
  (thinking on). It returns the extracted page body (`web_extractor_call.output`,
  capped by `maxFetchChars`), never the model summary.

Normally no DeepSeek per-search endpoint is used; only quota-exhaustion errors hand
the search to DSH's official DeepSeek Search API. Note: WorkBuddy's own web-search
switch, when enabled, takes over `web.searchProvider` at startup (points it at
`dsh-connect-workbuddy-search`); to keep the router selected, set
`web.searchProvider: dsh-qwen-websearch-auto` after enabling WorkBuddy search.

## Why this provider

- **Native search, real sources.** Retrieval and summarization happen in one
  Qwen request; the web search call reports the URLs it used, so `web_search`
  lists sources the way the tool expects.
- **No DeepSeek per-search fee while Token Plan has quota.** Searches are billed
  as Token Plan tokens; the official provider is used only as a quota fallback.
- **No scraping.** The original community plugin scraped DuckDuckGo, which now
  responds to server-side fetches with a bot-challenge page. This provider uses
  Qwen's server-side search instead.

## Install

From npm:

```bash
dsh plugin --profile <your-profile> add dsh-qwen-search
```

Or open **Plugins → Add plugin**, enter `dsh-qwen-search`, and use
the npm registry (the mainland-China mirror works after it syncs).

This package is a standalone replacement for upstream `dsh-qwen-websearch`.
Uninstall upstream first if it is installed, because both register the provider
id `qwen-token-plan`.

### DSH Go (Android)

The package is a normal DSH Host plugin and can be loaded by DSH Go's on-device
engine (DSH 0.3.0-rc.2, Node 24), desktop DSH 0.4.0-rc.1 (Node 24.22.3), or used
through a remote session connected to a desktop DSH host. `web_search` is shown
as a normal tool result. The `engines.dsh` range is `>=0.3.0-rc.2 <0.5.0-0`.

The WorkBuddy login/account settings panel adapts to narrow phone widths: account
rows stack vertically, buttons get larger touch targets, and the login dialog
opens as a bottom sheet. The same login flow works inside DSH Go's on-device
engine (no desktop host or `dsh-connect-workbuddy` plugin required).

On DSH Go the plugin also contributes a **native «Qwen 联网搜索» panel** under
「全部功能」 (`package.json.dshGo.contributes.panels`, placement `features`).
It shows WorkBuddy sign-in / search status and can start WorkBuddy sign-in or
enable WorkBuddy credit search. If `dsh-go-workbuddy` is installed, the first
start automatically turns on its `webSearch.enabled` once (marked in the
plugin's settings so a later manual off is respected); this registers
`dsh-connect-workbuddy-search`, so searches use the WorkBuddy provider and its
credit accounting instead of the native bridge. If that plugin is absent, the
panel offers the plugin's own WorkBuddy browser login.

For local mode, install it into the phone engine's `web` profile and restart
the engine if it does not hot-reload:

```bash
dsh plugin --profile web add dsh-qwen-search
```

For remote mode, installing on the phone is unnecessary: the plugin runs on
the connected desktop host. In either mode, save the Token Plan key under
`QWEN_TOKEN_PLAN_CN_API_KEY` in that engine's credential store. The official
DeepSeek fallback requires DSH's official search provider to be configured and
funded on the same engine.

## Configure

1. Store a Qwen Token Plan API key (`sk-sp-...`).
   - Easiest: **Settings → Models → Qwen4 (Token Plan)** (or any Qwen Token Plan
     provider) and save the key. It lands in the DSH credential store.
   - The published bundle defaults to `QWEN_TOKEN_PLAN_CN_API_KEY` for the
     mainland-China Token Plan gateway. Override `apiKeyEnv` if your key uses
     another credential reference.
   - Or export your chosen reference. The plugin tries `apiKeyEnv` first, then
     `QWEN_TOKEN_PLAN_API_KEY`, then
     `QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY`, then `DASHSCOPE_API_KEY`.
2. Nothing else is required: the bundle pins `web.searchProvider` to
   `qwen-token-plan`, so the existing `web_search` tool uses it immediately.
3. Optionally set the summarizer model in the provider row (`model:`, default
   `qwen3.8-flash`).

Check **Settings → Web search**: the provider appears as **Qwen Token Plan**.

## Configuration reference

Bundle patch:

```yaml
- id: web
  name: '@deepseek-ai/dsh-web'
  config:
    searchProvider: qwen-token-plan
    fetchProvider: http
- insert:
    - id: web-search-qwen
      name: 'dsh-qwen-search'
      config:
        apiKeyEnv: QWEN_TOKEN_PLAN_CN_API_KEY
        baseURL: https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1
        model: qwen3.8-flash
        effort: low
        maxToolCalls: 2
        fallbackProvider: deepseek-search-api
```

Provider options (row `config`):

| Field | Default | Meaning |
|---|---|---|
| `apiKeyEnv` | `QWEN_TOKEN_PLAN_CN_API_KEY` | First credential reference to try; override for other accounts/regions |
| `apiKey` | — | Literal key (prefer `apiKeyEnv`) |
| `baseURL` | `https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1` | Mainland-China Qwen Token Plan endpoint; use the Singapore endpoint for Singapore Token Plan accounts |
| `model` | `qwen3.8-flash` | Summarizer model |
| `effort` | `low` | Thinking effort for the search request (`low`/`medium`/`xhigh`) |
| `maxToolCalls` | `2` | Cap on server-side search calls per query |
| `systemPrompt` | built in | Search-answer instructions |
| `fallbackProvider` | `deepseek-search-api` | Registered DSH search provider to run when Qwen reports quota exhaustion; empty string disables the fallback |
| `maxFetchChars` | `30000` | Cap on page body characters returned by the `qwen-web-extractor` fetch provider |
| `enrichTitles` | `true` | Best-effort fetch of page `<title>` for Qwen search sources (Qwen only returns URLs) |

Calling Qwen: `POST {baseURL}/responses` with `tools: [{ "type": "web_search" }]`,
`reasoning_effort`, and `max_tool_calls`.

### Speed and timeouts

Measured against the Singapore Token Plan endpoint: a forced web search takes
~35 s at the model's default thinking level, ~22 s at `low`, and ~11 s with
`max_tool_calls: 2` — the shipped defaults. Disabling thinking entirely
(`enable_thinking: false`) makes search queries hang, so the provider keeps
thinking on at `low`. Each request also has a hard 110 s client-side ceiling
that fails with `WEB_SEARCH_TIMEOUT` instead of stalling.

DSH's `web_search` tool has its own timeout budget (`tool-web`
`searchTimeoutMs`, default 30 s). If searches time out, raise it, e.g. in your
profile patch:

```yaml
- id: tool-web
  config:
    searchTimeoutMs: 120000
```

### Quota fallback

This fork keeps Qwen Token Plan as the primary search provider and adds an
automatic fallback. When Qwen returns an HTTP 402, or a quota/credit/balance
exhaustion message (including the response's `error` object), the same
`web_search` call is forwarded to the DSH search provider named by
`fallbackProvider` — by default the built-in official
`deepseek-search-api` provider. That provider keeps its own credential and
billing configuration; this plugin does not read or duplicate its API key.

Only quota-exhaustion errors trigger the paid fallback. Authentication errors,
ordinary 429 rate limits, HTTP 5xx responses, timeouts and transport errors are
still returned as Qwen errors. Set `fallbackProvider: ''` to disable the
fallback. The fallback is invoked only when the configured provider is already
registered in the running DSH `web` service.

## Notes and limitations

- The bundle overrides the `web` row to pin the search provider and keep
  `fetchProvider: http`. If you use a different fetch provider, delete that
  override or change the value; otherwise `web_fetch` becomes ambiguous.
- If another search provider is also usable and you remove the pin, DSH reports
  `WEB_PROVIDER_AMBIGUOUS` until you pin one in **Settings → Web search**.
- Each search is a full Qwen request (search results included in the prompt), so
  it consumes Token Plan tokens; there is no separate per-search fee.
- Requires a Token Plan key; pay-as-you-go keys are not interchangeable.

## Credits

Provider structure based on
[umicorn07/dsh-web-search-qwen](https://github.com/umicorn07/dsh-web-search-qwen)
(MIT), with DuckDuckGo retrieval replaced by Qwen's native Responses `web_search`
tool and Qwen3.8 Flash summarization.

## Related

- [dsh-qwen4-effort](https://github.com/Archerkattri/dsh-qwen4-effort) — official Qwen4 effort levels for Qwen4 models on an existing Qwen Token Plan route.

## License

MIT
