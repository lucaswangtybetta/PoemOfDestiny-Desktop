<div align="center">

<img src="./plugin/assets/pod/pod.svg" width="88" alt="星灯港的罗盘" />

# 命定之诗 · POEM OF DESTINY

**Windows 独立端**　·　桌面　/　浏览器　/　手机　/　Codex　/　Antigravity

[开始使用](#开始使用)　·　[使用说明](./使用说明.txt)　·　[授权范围](#授权范围)　·　[作品官网](https://poem-of-destiny.com/)

</div>

一份存档可以在五个入口间接着玩。在电脑上建立故事，手机扫码继续阅读，回到 Codex 侧栏也能选择已连接的 Antigravity 续写。两种插件都可选，直接配置兼容 API 也能使用。

> **本仓库仅发布独立端源码。** 全新资料库附带示例故事《星灯港的夜航信》。命定正式角色卡、世界书、Prime 预设、专属地图与界面资源、MV、字幕和 Windows 成品包均未随仓库分发。请自行导入已获授权的内容。

## 开始使用

在 Windows x64 上安装 Git 和 Node.js。以下流程使用 Node.js 24.12.0 与 npm 验证。

```powershell
git clone https://github.com/lucaswangtybetta/PoemOfDestiny-Desktop.git
cd PoemOfDestiny-Desktop
npm ci
npm run build
npm run desktop
```

1. 打开欢迎页，选择 **开始新游戏 → 直接开始**。在空资料库中即可阅读示例故事的开场白，阅读无需密钥。
2. 需要续写时，打开 **设置 → API设置 → 正文写手**。填写兼容 Chat Completions 的 API 地址、密钥和模型，或选择已登录的 Codex、Antigravity 并按提示安装和连接插件。
3. 在正文下方输入行动并发送。想在手机上继续时，让手机和电脑连接同一可信 Wi-Fi，点击 **手机快连**，扫码或输入一次性配对码。电脑上的服务需保持运行。

仅使用浏览器时，构建后运行 `npm run reader`，按终端提示打开本机地址。安装并启用对应插件后，在 Codex 或 Antigravity 对话中输入 `/pod` 可打开侧栏。

## 游玩功能

| 场景 | 可以做什么 |
| --- | --- |
| 切换写手 | 共用本机资料库。两个插件同时连接时，可以在任一侧栏、桌面、网页或手机选择另一端的写手。支持复用会话或每轮新建，分别调整模型与思考强度 |
| 阅读与修改 | 选择皮肤，分开设置正文和对白的字体、字号及颜色。支持折叠状态变更与记忆摘要，按段查看原文和修改楼层 |
| 行动与生图 | 按兼容卡片的输出显示行动选项、人物资料和品级。可为角色建立生图档案，从带生图标签的楼层直接出图并设置头像 |
| 分开配置 | 正文、破线发送和生图可分别设置。使用图像功能需另备本机 ComfyUI 或相应的在线服务 |
| 迁移进度 | **设置 → 桌面管理 → 导入旧版副本** 可把已有进度复制到独立资料库。导入前请备份，并只加载可信来源的卡片和脚本 |

具体显示效果取决于导入的内容、预设与脚本。详见[操作说明](./使用说明.txt)与[字体来源](./plugin/assets/pod/fonts/README.md)。

## 开发和验证

- `npm run typecheck` 检查后台和界面类型，`npm test` 运行自动化测试。
- `npm run package:windows` 在本地构建 Windows x64 便携目录。打包需使用与 [Node 许可文件](./packaging/node-v24.12.0-LICENSE.txt)匹配的 Node.js 24.12.0。运行 `npm run verify:windows` 可在临时资料库用本机模拟接口验证桌面版。
- 已安装 .NET Framework 编译器时，`npm run package:all` 还可在本机生成单文件程序和 ZIP。构建产物放在 `release/`，不进入 Git。
- 主体代码在 [src/pod](./src/pod)、[src/agy](./src/agy)、[src/core](./src/core) 与 [src/ui](./src/ui)。[desktop](./desktop) 负责 Windows 窗口，[connectors](./connectors) 提供两个可选插件。

日常运行的数据默认保存在 `%LOCALAPPDATA%\PoemOfDestiny`。需要与正在游玩的版本分开测试时，先在新的 PowerShell 窗口设置独立目录和两个空闲的相邻端口，再运行应用。下面的示例使用 35426 和 35427。

```powershell
$env:POD_HOME = Join-Path $env:TEMP "POD-source-test"
$env:POD_PORT = "35426"
npm run desktop
```

请求会将续写或绘图所需的内容发送到选定服务，可能产生费用。请勿提交个人资料库、API 密钥、配对码、存档、生成记录或未经授权的素材。

## 授权范围

**独立端新增代码禁止商用。** 允许按[非商业使用许可](./LICENSE)学习、修改、构建和非商业分发。既有代码及第三方组件保留原许可，详见[来源说明](./NOTICE.md)和[文件清单](./docs/CODE_ORIGIN.md)。

《命定之诗与黄昏之歌》相关创作与素材适用[原制作组的内容二创与素材使用授权协议](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/master/docs/%E3%80%8A%E5%91%BD%E5%AE%9A%E4%B9%8B%E8%AF%97%E3%80%8B%E5%86%85%E5%AE%B9%E4%BA%8C%E5%88%9B%E4%B8%8E%E7%B4%A0%E6%9D%90%E4%BD%BF%E7%94%A8%E6%8E%88%E6%9D%83%E5%8D%8F%E8%AE%AE.md)。超出协议范围须另获授权，其他作者的作品与预设应分别遵循其授权。

## 致谢

**命定开发组**<br>
Rhys_z_瑞　Yoyo514　快乐柠萌茶　Hilo(404/403)　十七　三饺初华　镜梦幻　lili　北游<br>
仰望星空　K1nn　白鸟弥音　Aoo　青砚　Allomerus　jy　Richardooo

感谢 [Tavern-In-AGY](https://github.com/FACK-ANTHROPEEC/Tavern-In-AGY) 的开发者与贡献者。

感谢 SillyTavern、MagVarUpdate (MVU)、ST-Prompt-Template (EJS)、JS-Slash-Runner、[玄黄数据](https://github.com/AlbusKen/shujuku)、[RUBY](https://github.com/xm212617-code/RUBY) 以及 Model Context Protocol (MCP / MCP Apps) 社区。
