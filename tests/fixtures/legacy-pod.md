---
name: pod
description: 用户单独输入 pod、/pod、$pod、酒馆或打开酒馆时，在当前 Codex 对话的右侧栏打开本机酒馆阅读器。这个命令只负责打开。
---

# 打开酒馆

1. 使用 tavern 服务的 story_open_reader，参数为 `{"open":false}`。它会按需启动本机服务并返回 URL。
2. 立即调用 Codex 桌面端的 open_in_codex，参数为 `{"placement":"right","target":{"type":"browser","url":"<返回的本机 URL>"}}`，复用当前对话右侧栏。不要传 threadId，不打开系统浏览器。
3. 仅在桌面工具不可用时返回可点击的本机 URL。如果本轮没有热加载 tavern 服务，先验证本机配置的阅读器是否已运行，已运行时直接打开对应回环地址。若服务未运行，可按本机 tavern 配置的同一目录和端口运行 `node dist/agy/mcp-server.js --codex --reader --no-open`。
4. 打开后简短回复即可。不要读取新一轮写作上下文，不启动写手，不修改或提交故事。用户在右栏点击「发送」时，由本机阅读器独立处理。
