# 联网搜索（WorkBuddy 优先，Qwen Token Plan 兜底）

为 DeepSeek Harness 提供 `web_search` / `web_fetch` 能力。搜索**优先走 WorkBuddy**；WorkBuddy 不可用时按当前模型路由回退；网页抓取用 Qwen Token Plan 的 `web_extractor`。

## 它做什么

- 注册三个提供方：
  - `dsh-qwen-websearch-auto`（路由，默认选中）：
    1. WorkBuddy 搜索提供方（`dsh-connect-workbuddy-search`）已注册且可用 → **所有模型都走 WorkBuddy**（结构化结果：标题 / URL / 摘要）；
    2. 没装 `dsh-connect-workbuddy` 时，用 WorkBuddy 登录凭据直连它的搜索接口（原生桥）；
    3. 都不可用 → 按模型路由回退：千问模型 → 千问；DeepSeek → DeepSeek 官方搜索；其他 → 千问。
  - `qwen-token-plan`：千问 Responses API 的 `web_search`。只返回结构化来源（URL，标题尽力回读页面 `<title>`），不再把千问生成的总结当搜索结果。额度耗尽时回退 `deepseek-search-api`。
  - `qwen-web-extractor`：`web_fetch` 通过千问 `web_extractor` 抓取页面正文（截断上限 `maxFetchChars`，默认 30000），不是模型总结。

## 登录 WorkBuddy（不需要安装 dsh-connect-workbuddy）

**在 DSH 设置里登录（手机、桌面都能用）：** 打开 **设置 → WorkBuddy 登录**，点击 **登录 WorkBuddy**，
在弹窗里点 **打开 WorkBuddy 登录页**，在浏览器中完成登录（扫码或账号登录）。
页面会自动轮询，登录成功后显示「已登录」，之后联网搜索优先走 WorkBuddy。同一页还能重新登录、退出登录（只清除本插件自己的凭据）。

登录态保存在 `$DSH_HOME/dsh-qwen-search/workbuddy-auth.json`（权限 0600）。
本插件也会读取 `dsh-connect-workbuddy` 的凭据库 `$DSH_HOME/workbuddy-vault/<region>/<accountId>.json`。
登录过期后在同一页重新登录即可。

没有图形界面的宿主（或喜欢用终端）也可以运行：

```bash
node node_modules/dsh-qwen-search/workbuddy-login.mjs
```

按提示在浏览器里完成登录。可选参数：`--region cn|global`、`--no-open`、`--start-only`。

## 安装

```bash
dsh plugin --profile <你的profile> add dsh-qwen-search
```

或在插件市场搜索 / 在「添加插件」输入 `dsh-qwen-search`。

## 配置

- 默认 bundle patch 把 `web.searchProvider` 设为 `dsh-qwen-websearch-auto`、`fetchProvider` 设为 `qwen-web-extractor`。
- WorkBuddy 插件若开启联网搜索会接管 `web.searchProvider`；把 `web.searchProvider` 再切回 `dsh-qwen-websearch-auto` 即用本插件的路由（WorkBuddy 仍然优先）。
- 千问 key：`QWEN_TOKEN_PLAN_CN_API_KEY`（或 `QWEN_TOKEN_PLAN_API_KEY` 等）。
- 可选配置：`maxFetchChars`（默认 30000）、`enrichTitles`（默认 true）、`fallbackProvider`（默认 `deepseek-search-api`）。

## 限制

- 千问 `web_search` 只返回 URL（标题靠回读页面 title，部分站点拿不到），没有 snippet/summary。
- 千问搜索走模型 + thinking，较慢（约 10–20 秒）；WorkBuddy 搜索约 0.4–3 秒。
- WorkBuddy 登录凭据有有效期，过期后需重新登录。
