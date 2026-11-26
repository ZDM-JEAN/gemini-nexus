# 功能手动验证清单（多页面读取 + Web 提供器诊断）

上游 v5.4.0 为新底座后重新实现的两个自研功能，发布前需按本清单手动验证。
自动化门禁（`npm run check`）覆盖构建与单测，但**浏览器内行为必须手动确认**。

## 前置：生成可加载的扩展目录

根目录是**源码**，直接加载会报错（如 `Failed to resolve module specifier
"katex/dist/katex.min.css"`）——因为源码里的 HTML 引用的是未打包的裸模块。
必须先打包，再加载产物目录：

```bash
npm run package:extension   # = vite build + 组装到 artifacts/chrome-extension
```

1. 打开 `chrome://extensions`，右上角开启「开发者模式」。
2. 点「加载已解压的扩展程序」，选择 **`D:\test\gemini-nexus\artifacts\chrome-extension`**。
3. 打开任意网页，点击扩展图标打开侧栏（side panel）。
4. 改代码后需重新 `npm run package:extension`，再在扩展卡片点「重新加载」。

> ⚠️ **易错点**：根目录 `D:\test\gemini-nexus` 也能被当作扩展加载（它也有 `manifest.json`），
> 且卡片名与产物**完全相同**（都是 `Gemini Nexus`）——一旦误载，侧栏会用源码渲染并报
> `Failed to resolve module specifier "katex/dist/katex.min.css"`，界面只剩标题。
> 加载产物前，先把已存在的同名「根目录」卡片**移除**，避免开到错误的那一个。

## A. 多页面读取

| #   | 步骤                  | 期望结果                                                                |
| --- | --------------------- | ----------------------------------------------------------------------- |
| A1  | 开 3–4 个不同网页标签 | —                                                                       |
| A2  | 点击底栏「多页」按钮  | 弹出「选择要读取的页面」对话框，先显示「正在加载标签页...」             |
| A3  | 对话框加载完成        | 列出当前窗口的标签页，含 favicon、标题、域名                            |
| A4  | 勾选 2–3 个页面       | 行呈选中态（勾选框填充主色），可再次点击取消                            |
| A5  | 点「确定」            | 对话框关闭，「多页」按钮呈激活态                                        |
| A6  | 发送「总结这些页面」  | 模型回复内容覆盖所选页面，且请求体内含各页 `Webpage Context (<url>)` 块 |

使用只含合成文本的页面做测试。两页正文应进入同一次请求的用户消息，作为带来源的
“Selected webpage references”数据，而不是作为系统指令。普通 HTTP/HTTPS 页面标签不含查询串与片段。
DeepSeek Web 应用与官方 DeepSeek API 是不同入口；这里验证的是官方 API 兼容请求。
正式密钥和内网页面不得用于隔离测试。

## B. 单页模式回归

| #   | 步骤                               | 期望结果                                                           |
| --- | ---------------------------------- | ------------------------------------------------------------------ |
| B1  | 只选中一个网页，点底栏「页面」按钮 | 单页上下文开关激活，行为与旧版一致                                 |
| B2  | 发送消息                           | `systemInstruction` 含单条 `Webpage Context (reference only; ...)` |

## C. 上下文超长告警

代码阈值：`PAGE_CONTEXT_WARNING_THRESHOLD = 120000`（字符）。

| #   | 步骤                                                       | 期望结果                                          |
| --- | ---------------------------------------------------------- | ------------------------------------------------- |
| C1  | 勾选一个正文极长的页面（或同时勾选多个，累计 > 12 万字符） | 发消息时状态栏出现超长告警提示，约 5 秒后自动消失 |
| C2  | 未超阈值时                                                 | 无告警                                            |

## D. Web 提供器诊断日志

触发一次网页失败（如登出 Gemini 网页版使会话过期），在侧栏/后台 DevTools Console 应看到：

| 场景         | 期望日志前缀                                                                      |
| ------------ | --------------------------------------------------------------------------------- |
| 发起请求     | `[Gemini Web] Requesting model: <model>`                                          |
| 响应体为空   | `[Gemini Web] Response body is empty` + `{status,statusText,contentType}`         |
| 无法解析响应 | `[Gemini Web] Unparseable response` + `{status,statusText,contentType,rawLength}` |

## E. 自动化门禁

```bash
npm run check   # format:check + build + tsc --noEmit + knip + vitest
```

期望：全部通过（当前 202 文件 / 1443 通过 / 1 跳过）。

## 记录

| 项                | 结果 | 备注 |
| ----------------- | ---- | ---- |
| A 多页面读取      | ☐    |      |
| B 单页回归        | ☐    |      |
| C 超长告警        | ☐    |      |
| D 诊断日志        | ☐    |      |
| E `npm run check` | ☐    |      |
