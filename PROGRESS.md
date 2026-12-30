# Project Progress & Context Snapshot

## 1. 当前状态与里程碑
- **项目基底**：`TavernInAGY` — 基于 Antigravity 原生插件体系（MCP Apps + Local MCP Server + Lifecycle Hooks + Skill + Custom Agents）打造的本地互动小说与角色扮演创作引擎（Apache-2.0，纯本地官方协议，零反代、零凭据抽取）。
- **当前阶段**　`v0.16.0` 正式版。模块分工见 [ARCHITECTURE.md](./ARCHITECTURE.md)。
- **本版交付**　设置页增加兼容插件目录，六个托管扩展可按实测版本安装，另支持从 JSON 导入全局助手脚本。托管扩展和助手脚本均可在插件页开关。阅读区新增扩展菜单，改进读写世界书、换卡、换档和慢速加载时的行为。实测环境与限制见 [ST 扩展路线图](./docs/ST_EXTENSION_ROADMAP.md)。
- **阅读与存档**　支持从新回复首行开始阅读、输入框跟随正文字号、重 Roll 草稿保护、存档与楼层删除确认、ST JSONL 导出和手机端导入。滑动窗口可沿用预设小总结，普通世界书不再按默认共享预算截断命中词条。
- **上一版（`v0.15.0` 正式版核心交付）**：
  - **社区 PR #24 / #25 / #27 / #28 / #29 / #30 全部集成与三轮红队加固**：插件内检查与一键后台自更新（含跨平台代理与离线校验）、正文方向键翻开场白/重 Roll 候选回复（`.jsonl.swipes` + Windows Node 24 非 ASCII `unlinkSync` 修复）、原地编辑玩家发言并确认重 Roll、Windows 桌面端面板伪全屏侧车（实验性，默认关闭）、原生 ST & 酒馆助手运行时兼容与后台 `/trigger` 实收校验。
  - **体验与稳定性补完**：新增「米白日间」「AGY 伪装」两套面板皮肤（作用域隔离，不污染角色卡 iframe）与百分比阅读版心宽度（`60%～100%` 兼容旧像素配置）；桌面阅读区与底栏引入原生 `popover` 折叠菜单与自适应输入框（Companion Web 零侵入）；表格数据库与 Swipes 按回复隔离快照并在异步填表过期时自动丢弃；Helper 独立 `/trigger` 改读实时输入框并补齐 `/setinput` 宏展开。
- **v0.15.0 发布时的验证状态**：`npm run typecheck`、Windows PowerShell 几何测试（`tests/tavern-fullscreen.ps1`）、全量 `vitest`（73/73 套件、817/817 用例，含真实 Chrome E2E）、`npm run build`、`npm run build:release` 与本地安装全绿。

## 2. 架构约束与关键契约
- **目录与分层红线**：`src/core/` 零 AGY 宿主依赖；`src/agy/` 薄适配层；`src/ui/` 单文件打包（`vite-plugin-singlefile`），面板皮肤通过 `.app-shell[data-ui-theme]` 隔离，移动端专属 UI/CSS 独立放在 `CompanionMobileChrome.tsx` + `companion-mobile.css`。
- **核心契约**：
  - `mcp-server.ts`：对外仅暴露 **7 个** MCP 工具（6 公开 + 1 `APP_ONLY_META` 网关 `story_app_call`），内部动作走 `registerAppAction`，大载荷经 `McpResponseChunker` / `McpRequestReassembler` 透明分片；
  - `sandbox-shim.ts`：`IS_HELPER_RUNTIME` 下 `window.parent` 被代理为 `parentProxy`，凡涉及 `postMessage` 或 `evt.source` 校验必须使用 `originalParent`；宿主共享 `jQuery`（`__tavernHostOwned`）卸载仅解绑 `.tavernCardStage` 命名空间，绝不调用无参 `.off()`；`createChatApiFetch` 必须保持 100% 自包含；
  - 发行与安装：程序目录 `~/.gemini/config/plugins/tavern-in-agy`（无 `node_modules`），用户数据目录 `~/.gemini/antigravity/plugin_data/tavern-in-agy`；`npm run bump:version -- <ver>` 同步 4 处版本号；GitHub Release 标题始终保留 **`TavernInAGY vX.Y.Z`** 前缀；启用插件内更新后绝不复用已发版本号；文案不写“推荐”；
  - 智能体清单：7 个 `plugin/agents/*.md` 保持 `excludeDefaultComponents: false`；加强版保留 `1o-11`；导演俏皮 `喵～` 进度便签规则不可误删；
  - 严禁提交未跟踪目录 `台账内容/`、`dist-release/` 及私人角色卡/预设文件。
- **环境约束**：Windows PowerShell 5.1 不支持 `&&` / `||`（用 `;` 并检查 `$LASTEXITCODE`）；远端 git/gh 操作配置 `$env:HTTPS_PROXY` / `$env:HTTP_PROXY`（`http://127.0.0.1:7897`）。

## 3. 近期架构进展与后续验证
1. 已将侧栏阅读区、素材库、记忆和设置页拆分，`src/agy/mcp/` 按业务注册动作，`src/ui/compat/` 隔离扩展与助手协议，`im-delivery.ts` 消除 IM 静态循环；`npm run typecheck` 现覆盖前后端，`vitest` 76/76 套件（829 用例）与发行包构建全绿。下一步在真实 AGY 环境持续复查切窗、长对话、第三方扩展和原有卡片。
2. 持续跟进 `v0.15.0` 正式版社区反馈与插件内自更新体验。
3. 视需求按 `docs/EXTENSION_AGENT_GENERATION_DESIGN.md` 评估是否落地带防刷护栏的 AGY 轻量子智能体代跑。
4. [SillyTavern 前端扩展兼容路线图](./docs/ST_EXTENSION_ROADMAP.md) 的 P0 至 P2 已在 `dev` 实现，覆盖保存与冲突保护、清单激活、设置和命令、生成事件、原生提示词、拦截和取消。生成入口复用 `sendTextToChat`，Stop 和 MCP 仍共用 `commitStoryTurn`。P3 已用七个社区样本完成三轮验证，覆盖自动填表、记忆回滚、同楼候选、扩展宏、自动绘图、群聊、跨平台迁移和请求改写等流程。P3.1 已用三组组合和无插件侧栏比对发送、编辑和切档，修复请求重复拦截、切档通知过早和世界书方法持有旧窗口的问题。部分组合中手机请求可能绕过助手改写。模型和绘图服务使用模拟响应。向量自动注入和携带数据新建对话尚未通过，具体结果和限制见路线图。真实 AGY 长对话仍待验证。

## 4. 核心文件索引
- [贡献指南](./AGENTS.md) 列出按用户操作定位的入口、相关测试和注释示例。
- `src/ui/reader/`、`src/ui/library/`、`src/ui/settings/` 各自维护页面交互。面板读取的共享类型见 `src/ui/app-model.ts`。
- `src/agy/mcp/actions.ts` 为业务注册索引，`mcp-server.ts` 组装实例服务和分片网关。
- `lib/update-manager.mjs` / `lib/lifecycle.mjs` / `lib/proxy-detect.mjs` / `lib/proxy-fetch.mjs` / `lib/activity-probe.mjs`：插件内自更新引擎、原位恢复、跨平台系统代理栈与活动探针
- `src/agy/update-service.ts` / `update-store.ts` / `update-runtime.ts` / `update-lock.ts` / `src/ui/UpdatePanel.tsx`：后端更新检查/缓存/锁判定/运行时桥接与更新 UI
- `src/ui/ReaderMenu.tsx` / `src/ui/themes.css` / `src/ui/reader-arrows.ts`：桌面阅读折叠菜单、三套面板换肤样式与正文方向键导航
- `src/ui/sandbox-shim.ts` / `MvuZodRuntimeHost.tsx` / `st-api-proxy.ts`：ST 兼容桥、helperRuntime 虚拟环境、实时 `/trigger` 回执与 CSP 安全内联 ESM 执行器
- `src/core/story-log.ts` / `src/agy/table-db-runner.ts`：剧情 JSONL、`.jsonl.swipes` 候选回复与按回复隔离的 TableDB 快照
- `src/agy/panel-fullscreen.ts` / `src/ui/PanelFullscreen.tsx` / `plugin/sidecars/tavern-fullscreen.ps1`：Windows 桌面端面板伪全屏侧车、状态机与可选快捷键
- `src/agy/external-api-client.ts` / `src/ui/sandbox-api-proxy.ts` / `src/agy/companion-web.ts`：外部模型 API 转发与 E2E 加密移动端伴侣服务
