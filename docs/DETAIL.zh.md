# 联网搜索（WorkBuddy 优先，Qwen Token Plan 兜底）

为 DeepSeek Harness 提供 `web_search` / `web_fetch` 能力。搜索**优先走 WorkBuddy**；WorkBuddy 不可用时按当前模型路由回退；网页抓取用 Qwen Token Plan 的 `web_extractor`。

## 它做什么

- 注册三个提供方：
  - `dsh-qwen-websearch-auto`（路由，默认选中）：
    1. WorkBuddy 搜索提供方（电脑端 `dsh-connect-workbuddy-search`、手机 DSH Go 的 `dsh-go-workbuddy-search`，或其他注册 ID 同时包含 `workbuddy` 和 `search` 的提供方）已注册且可用 → **所有模型都走 WorkBuddy**（结构化结果：标题 / URL / 摘要）；
    2. 没装 `dsh-connect-workbuddy` 时，用 WorkBuddy 登录凭据直连它的搜索接口（原生桥）；
    3. 都不可用 → 按模型路由回退：千问模型 → 千问；DeepSeek → DeepSeek 官方搜索；其他 → 千问。
  - `qwen-token-plan`：千问 Responses API 的 `web_search`。只返回结构化来源（URL，标题尽力回读页面 `<title>`），不再把千问生成的总结当搜索结果。额度耗尽时回退 `deepseek-search-api`。
  - `qwen-web-extractor`：`web_fetch` 通过千问 `web_extractor` 抓取页面正文（截断上限 `maxFetchChars`，默认 30000），不是模型总结。

## 登录 WorkBuddy（不需要安装 dsh-connect-workbuddy）

登录面板在**两个地方**都能打开（手机、桌面相同），内容是同一套：

- **设置 → WorkBuddy 登录**
- **插件 → Qwen 联网搜索 → 设置**（标签页）

面板功能（手机窄屏会自动适配：账号行上下排列、按钮加大到适合触控的尺寸、登录弹窗以底部面板形式展开）：

- **优先使用 WorkBuddy 搜索**开关：开启时搜索优先走 WorkBuddy；关闭后不使用 WorkBuddy，按当前模型路由回退到千问 / DeepSeek，已保存的登录凭据保留。
- **在设置侧栏显示「WorkBuddy 登录」**开关：关闭后，点头像进入设置时侧栏不再显示「WorkBuddy 登录」这一项；在插件详情页的「设置」标签里仍可重新打开。
- **登录 WorkBuddy / 添加账号**：点按钮后弹窗显示授权链接；点 **打开 WorkBuddy 登录页** 在浏览器完成登录（扫码或账号登录），页面自动轮询并保存账号、设为当前使用。
- **账号列表**：可添加多个账号，显示昵称、地区、账号尾号、有效期、**当前使用**标记和来源。
- **使用**：在可见账号之间切换当前使用账号；有 WorkBuddy 插件只读账号时只显示只读账号，本插件账号保留为隐藏后备。
- **退出登录**：退出当前选中的本插件账号；如果还有别的账号，会自动切到下一个；没有就变未登录。
- **删除**：对非当前使用的本插件账号可直接删除，不动当前账号。
- 标有 **WorkBuddy 插件** 的账号来自 `dsh-connect-workbuddy`（`$DSH_HOME/workbuddy-vault/<region>/<accountId>.json`），只能查看或切换使用，不能在本页删除/退出；页面会提示到 **设置 → WorkBuddy** 里退出登录。
- **优先使用其他 WorkBuddy 插件账号（只读）**：手机上安装并在 `dsh-go-workbuddy` 里登录后，本插件会读取 `$DSH_HOME/.workbuddy-auth.cn.json` / `.global.json` 里的登录态（标为「WorkBuddy 插件」，只读）；电脑上的 `dsh-connect-workbuddy`（`workbuddy-vault`）同样兼容。只要存在这类只读账号，本插件就优先使用它（先使用其他插件已注册的 WorkBuddy 搜索提供方，其次使用只读凭据）；本插件自己登录的账号保留为后备。本插件不修改其他 WorkBuddy 插件的配置。
- **DSH Go 原生面板**：手机版「全部功能」里会出现 **Qwen 联网搜索** 原生卡片。有只读账号时，面板只显示只读账号、说明文字和电脑端一致；没有只读账号时才显示本插件自己保存的账号，并提供 **登录 WorkBuddy / 添加账号、查看账号列表、点账号切换、退出当前账号、删除其他本插件账号、开启/关闭 WorkBuddy 搜索、刷新**。如果别的 WorkBuddy 插件把宿主搜索提供方切走了，DSH Go 上会把它切回本插件的路由器（不改那个插件的配置）。
- **最近一次搜索路由诊断**：电脑端 Web 设置页和手机 DSH Go 原生面板都会显示最近一次搜索实际走过的路径和时间，例如 `WorkBuddy 提供方（dsh-go-workbuddy-search，积分搜索）`、`本插件 WorkBuddy 原生桥（不计积分）`、`模型路由回退（提供方 ID）` 或 `Qwen 兜底`；每次搜索也会向 Host 日志写入 `[dsh-qwen-search] last search route=...`。这个诊断只说明路由，不读取也不显示 WorkBuddy 积分余额。

本插件登录的账号保存在 `$DSH_HOME/dsh-qwen-search/workbuddy-accounts.json`（权限 0600）；`workbuddy-auth.json` 保留为当前账号的镜像，兼容旧版本。开关状态保存在同目录的 `settings.json`。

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
- `web_search` 是否优先走 WorkBuddy 由 **设置 → WorkBuddy 登录** 里的开关控制（默认开启）；关闭后路由器按模型路由回退到千问 / DeepSeek。
- WorkBuddy 插件若开启联网搜索会接管 `web.searchProvider`；本插件在电脑端和 DSH Go 上都会在启动后自动检查，发现它指向 WorkBuddy 搜索提供方时切回 `dsh-qwen-websearch-auto`，之后每 5 秒再检查一次。不改 WorkBuddy 插件自身配置，也不动其他明确选择的提供方。
- 千问 key：`QWEN_TOKEN_PLAN_CN_API_KEY`（或 `QWEN_TOKEN_PLAN_API_KEY` 等）。
- 可选配置：`maxFetchChars`（默认 30000）、`enrichTitles`（默认 true）、`fallbackProvider`（默认 `deepseek-search-api`）。

## 限制

- 千问 `web_search` 只返回 URL（标题靠回读页面 title，部分站点拿不到），没有 snippet/summary。
- 千问搜索走模型 + thinking，较慢（约 10–20 秒）；WorkBuddy 搜索约 0.4–3 秒。
- WorkBuddy 登录凭据有有效期，过期后需重新登录。
