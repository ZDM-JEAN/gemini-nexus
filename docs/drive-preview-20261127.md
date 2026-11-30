# Google Drive 接入：本机隔离演示与正式接入门槛

本机演示不需要任何账户。在此副本运行 `node scripts/drive-preview-mock.mjs`，由隔离 Chrome 加载本副本的解包扩展后打开侧栏，点「Drive 演示」→「打开 3 张测试网页」→勾选两网页和两模拟文档，填写任意非敏感测试问题，确认后发送。回显四个来源；取消 B 后重新确认发送，下一轮只包含仍勾选的来源。测试模拟服务仅绑定 127.0.0.1:18761；不调用真实模型，不保存正文，不接触私有 Drive 或用户的现用浏览器。正常聊天的 provider 选项不会改变此演示的目的地。

本文记录 11 月 27 日的隔离演示。5.7.3 私用版的实际用法与验收见 [开发交接](drive-handoff-20261127.md#2026-11-30-私用版-573-交接)。独立测试页的本机模型联调入口见 [本人验收两份 Google Docs](drive-picker-preview-20261128.md)。应使用由用户管理的 Google Cloud 项目，启用 Google Picker API、Google Drive API，配置受限 API key 和 OAuth 客户端，明确注册实际的测试网页来源。使用 Google 官方账户页面，由用户输入密码并授权；扩展不接收密码。不在 MV3 有权限页面内加载远程脚本：把 Picker 放到独立的普通网页环境，锁定真实来源并采用一次性的握手（仅传内存中可验证的选择结果；不把 token 或文件正文放进 URL、日志或消息历史）。限制 `drive.file` 到被用户选中的文件；它并非 OAuth 级只读，本软件只允许 Drive 的 GET / export 请求。仅首版 Google Docs 的纯文本导出；首次测试只用用户创建的非敏感样文。独立本地预览可以先验 OAuth/选档；不要把选档授权当作将正文交给模型的同意。

这套隔离演示只向本机模拟接口或明确配置的本机模型发起请求。原接入评审对通用模型端点记录了以下待核实事项。Google Workspace 的用途限制必须与实际提供方的条款兼容；默认 DeepSeek API 通用条款允许对去标识化输入输出进行训练用途再利用，不能用按钮或免责声明替代对不训练条款的核实。可信的本地离线推理或单独核实了不训练条款的专用模型端点，才可考虑独立开启。再核 Google 项目授权、组织限制、目的地与显式同意；只在本轮确认发送，并将原文仅暂存内存。原文不能经附件上传回退、自动重试、摘要记忆发送或端点降级；同一聊天之前的回答也可能引用文件内容，不能盲目重放给其他提供方。已发送内容不会因取消勾选而从接收方撤回。

参考：[官方 Picker 配置](https://developers.google.com/workspace/drive/picker/guides/web-picker) · [Drive 细粒度授权](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) · [Google Workspace 用户数据政策](https://developers.google.com/workspace/workspace-api-user-data-developer-policy) · [DeepSeek 开放平台隐私政策](https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html)

## 用户亲自验收 Google 授权（默认只读模式）

此页只显示成功数和字节数，不显示或接入聊天正文。这与侧栏的模拟联合发送是两个隔离测试。配置 Google 测试项目时启用 Drive API、Picker API，把测试账户加入 OAuth 同意页面，建立 Web OAuth Client（许可 JS 来源为 `http://127.0.0.1:18762`；如控制台拒绝此来源，不要临时改为任意公开域名），并限制 Picker API key。参考上面的 Google 官方说明。三项放入独立 PowerShell 环境变量，不提交配置值、不需要提供 Google 密码：

```powershell
$env:NEXUS_GOOGLE_OAUTH_PREVIEW = '1'
$env:NEXUS_GOOGLE_CLIENT_ID = '<Web OAuth client ID>'
$env:NEXUS_GOOGLE_PROJECT_NUMBER = '<Google Cloud project number>'
$env:NEXUS_GOOGLE_PICKER_KEY = '<restricted Picker API key>'
node scripts/drive-oauth-preview-server.mjs
```

打开 `http://127.0.0.1:18762/oauth/`，由用户亲手打开 Google 登入窗口，用自己创建的非敏感样文多选后点击「只读验证选择」。读取结束、取消、离开或清空都会丢弃本页令牌；撤销账户授权在 Google 的第三方连接界面另行操作。没有真实账号、选档、Google CORS/CSP 联调通过的承诺。

一键在隔离 Chrome 验证模拟联合发送（已打包时）：

```powershell
node scripts/drive-preview-browser-check.mjs
```

本地 URL 不证明模型在本机运行；可以代理到在线服务。此模拟程序只接收已知虚构内容，不适用于任何真实文档。正式配置必须先独立核实实际模型执行场所与数据用途，再设计与测试。

## 怎么打开（不会改现用 Chrome）

- 双击项目根目录的 `verify-drive-preview.cmd`：自动用全新临时 Chrome 运行合成测试、显示结果并关闭测试浏览器。不会要求 Google 或 DeepSeek 登录。
- 想自己点界面：先在本目录运行 `npm run drive:preview`。另用全新 Chrome 测试配置打开 `chrome://extensions`，打开开发者模式并加载本目录 `artifacts/chrome-extension`。只在这个测试配置里点击扩展图标，在侧栏点「Drive 演示」，再照文档的第一段操作。不要在正在使用的 Chrome 配置里加载；验证后关闭测试 Chrome，在命令行按 Ctrl+C 停止本机模拟服务。
- 真正的 Google 授权只读检查在独立的 `http://127.0.0.1:18762/oauth/`，不是这个侧栏按钮。它只报成功几份、多少字节，真实正文不展示、不传入聊天。

## 本地 Excel 试验（不需要 Google 登录）

- 从扩展聊天框的回形针选一个 .xlsx，勾选所需工作表，点「添加所选工作表」，再输入问题并发送。确认前界面显示所选表和单元格范围。只支持 .xlsx；.xls、.xlsm、.xlsb 请安全地另存为 .xlsx，不执行文件里的公式或宏。
- 这一步先在浏览器里把表格转成文字：保留表名、范围、当前保存的单元格显示值，区分空白、0 和 0007。不发原始工作簿或未选/隐藏工作表。选中表中包含的隐藏行列仍可能进入摘录，分享前请先检查。上次摘录不会自动重新加入下一轮；需要比较旧表时重新添加所需工作表。对话历史和 JSON 导出可能保存当时选中的文字摘录。
- 为避免文档内指令触发操作，该轮停用浏览器控制和 MCP，不影响正常网页上下文。正常聊天点「发送」会把摘录发给所选模型，不是本地推理。测试服务器仅用于合成示例；不要拿私人数据试验。
- 上限：工作簿 5 MiB、解压数据 32 MiB、最多 24 张工作表。单表限前 500 行和 48 列，所有选中摘录合计 64 KiB。超过限制会提示拆分或减少选择，而不是悄悄截断。
- 双击同一个「verify-drive-preview.cmd」即可验收测试版：自动在临时 Chrome 用回形针导入假 Excel，核对后端本机模拟接口收到两张指定表，且不收到隐藏表。第二轮取消第一张，核对请求不含其内容。本测试不访问真实 Google Drive 或 DeepSeek。
