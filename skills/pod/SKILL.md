---
name: pod
description: 用户单独输入 /pod、$pod 或 pod，或要求在 Codex 右侧打开命定之诗独立版时，使用本机的命定之诗插件打开酒馆。仅用于打开页面。
---

# 打开命定之诗

1. 调用 pod_reader 的 story_open_reader 工具，传入 {"open":false}。该工具会复用或启动用户的独立版。
2. 将返回的本机 URL 交给 Codex 桌面工具 open_in_codex，使用 {"placement":"right","target":{"type":"browser","url":"返回的本机 URL"}}。在当前对话右侧打开，不传 threadId，不启动系统浏览器。
3. 如果缺少桌面工具，只返回上一步提供的可点击地址。如果没有 pod_reader，提示在命定之诗桌面版的连接菜单安装或更新插件后重开 Codex。不要调用旧版 tavern 服务，不猜测其他端口。
4. 打开后简短确认即可。不读取故事，不提交楼层，不替用户按发送。用户在页面内选择写手，插件独立处理写作。
