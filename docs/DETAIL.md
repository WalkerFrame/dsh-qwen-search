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

Open DSH **Settings → WorkBuddy 登录**, click **登录 WorkBuddy**, then
**打开 WorkBuddy 登录页** and finish the sign-in in the browser (QR code or account).
The dialog polls automatically and shows **已登录** when done. The same page works on
DSH mobile; it also offers sign-in again and sign-out (removes only this plugin's own
credential). The credential is saved to
`$DSH_HOME/dsh-qwen-search/workbuddy-auth.json` (mode 0600). The plugin also reads
`dsh-connect-workbuddy`'s vault at
`$DSH_HOME/workbuddy-vault/<region>/<accountId>.json`.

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
