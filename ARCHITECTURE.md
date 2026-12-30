# TavernInAGY 架构与扩展路径

当前模块化结构已合入 `main`（日常协作分支 `dev` 与之同步）。入口与相关测试见 [AGENTS.md](./AGENTS.md)。本页解释代码的归属和跨模块约定。旧版设计记录有助于理解历史决策，具体协议以当前实现与测试为准。

## 沿一次操作找代码

以侧栏切换候选回复为例，按下方向键后会经过以下位置。

1. [reader-controls.ts](src/ui/reader/reader-controls.ts) 决定当前界面是否允许操作。[App.tsx](src/ui/App.tsx) 的事件处理器再查实时输入和发送状态，避免把正在编辑的文本误当作翻页请求。
2. `swipeReply` 通过 [callAppTool](src/ui/app-rpc.ts) 发出 `story_app_swipe_reply`。桌面和 Companion 共用动作名及参数。
3. [mcp-server.ts](src/agy/mcp-server.ts) 的 `story_app_call` 处理请求分片和校验。[history.ts](src/agy/mcp/history.ts) 核对角色、存档、轮次和忙碌状态。
4. [StoryLogStore.swipeReply](src/core/story-log.ts) 保存离开的候选，切换到已有候选或请求生成。已有候选共享楼层号，按 `turnId` 区分。等待新候选期间，原回复可恢复。
5. `syncAfterHistoryChange` 协调会话、分析和表格恢复。新状态若随候选变化，在这里检查回滚、换候选、取消生成三条路径。验证见 [story-turn-integrity.test.ts](tests/story-turn-integrity.test.ts)。

## 选择最小改动范围

| 新需求 | 起点 | 需要保留的行为 |
| --- | --- | --- |
| 阅读器按钮或菜单 | [reader](src/ui/reader/) | 控件派生状态在 `readerControls`。发送仍调用 `sendTextToChat`。通道受理与生成完成是两个时刻 |
| 设置或记忆子页 | [settings](src/ui/settings/) | 当前草稿跨标签保留。桌面限定操作应沿用 Companion 显示条件。持久配置类型来自 [core/types.ts](src/core/types.ts) |
| 角色、预设、世界书 | [library](src/ui/library/) | 展示留在对应页面。跨页的收藏队列、未保存编辑和待确认导入由根部调用的 Hook 保存 |
| 原生 ST 扩展或助手 | [compat](src/ui/compat/)、[useHelperControl](src/ui/useHelperControl.ts) | 区分宿主模块与 iframe。嵌入脚本只能访问显式传入的依赖。新命令复用原回执协议 |
| 正文或 IM | [commit-turn.ts](src/agy/commit-turn.ts)、[im-delivery.ts](src/agy/im-delivery.ts) | 两种写手交付路径共用 `commitStoryTurn`。已捕获的轮次和存档标识随异步任务传递 |
| 保存新数据 | [storage.ts](src/core/storage.ts)、[story-log.ts](src/core/story-log.ts) | 先确定数据属于插件、角色、存档、楼层还是候选。旧数据缺少新字段时仍能读取 |

## 增加侧栏动作

先搜索已有动作。比如新增一个外观选项，通常沿用 `story_app_update_config`，核对核心默认配置、[参数校验](src/agy/mcp/settings.ts)、[面板模型](src/ui/app-model.ts) 和消费组件即可。

确实需要新动作时，从 [业务注册索引](src/agy/mcp/actions.ts) 选择对应模块。已有领域直接在其 `register*Actions` 函数中注册。新领域才需要在索引和入口接线。用 `Pick<ActionContext, …>` 描述实际需要的服务，避免注册时读取存档或启动引擎。按需加载的引擎在请求回调里取得，安装目录由入口传入，发布包中的模块可能位于分块目录。

## 回归检查

- `npm run typecheck` 检查后端和侧栏。单独检查侧栏可运行 `npm run typecheck:ui`。
- `npm test` 包含 [分层及静态循环检查](tests/architecture.test.ts)。发现循环时先看是否仅需要类型。若双方都需要执行同一段逻辑，提取共同依赖，例如 IM 命令与监听器共用消息投递。
- `npm run build` 检查开发构建。涉及入口、打包路径或动态导入时再验证 `npm run build:release`。
- 涉及宿主时记录实测范围。模拟 MCP 可以验证调用与返回值，真实 AGY 的窗口切换、长时后台任务、第三方卡片仍需在相应环境验证。
