# 许可与来源说明

本仓库公开的是 Windows 独立端的源码。请按代码和素材各自的来源使用。

| 内容 | 许可与来源 |
| --- | --- |
| 独立端新增代码及有独立著作权的改动 | [新增代码非商业使用许可](./LICENSE)。未经权利人事先书面授权不得商用 |
| 原有的酒馆引擎、阅读器、工具和兼容实现 | 保留原有 [Apache License 2.0](./LICENSES/Apache-2.0.txt) 和相关署名。在混合文件中，原代码仍按原许可使用 |
| 命定原作、二创与素材 | 遵循原制作组的[内容二创与素材使用授权协议](https://github.com/The-poem-of-destiny/IndependentFront-for-destined-journey/blob/master/docs/%E3%80%8A%E5%91%BD%E5%AE%9A%E4%B9%8B%E8%AF%97%E3%80%8B%E5%86%85%E5%AE%B9%E4%BA%8C%E5%88%9B%E4%B8%8E%E7%B4%A0%E6%9D%90%E4%BD%BF%E7%94%A8%E6%8E%88%E6%9D%83%E5%8D%8F%E8%AE%AE.md)。超出协议范围须另获授权 |
| 字体 | [字体列表与授权文件](./plugin/assets/pod/fonts/README.md)保留各作者署名，适用 SIL Open Font License 1.1 |
| Node.js、Electron 和软件依赖 | 见 [Node.js 许可](./packaging/node-v24.12.0-LICENSE.txt)、[依赖清单](./package.json)及各依赖随附的许可 |

## 修改说明

[文件来源清单](./docs/CODE_ORIGIN.md)记录独立端新增的文件和修改过的已有文件。已有实现来自项目作者维护的 Tavern-In-Codex 代码快照，其中包含 [Tavern-In-AGY](https://github.com/FACK-ANTHROPEEC/Tavern-In-AGY) 既有成果。保留[原项目说明](./UPSTREAM.md)供查阅。感谢相关作者和贡献者。

本次独立端改动涉及 Windows 窗口与打包、本机资料库、Codex 和 Antigravity 连接、局域网访问、界面、阅读排版、生图及测试。公开源码另行适配了无专属资源时的欢迎页、示例开局和构建流程。更改记录用于区分来源，不会将已有代码重新许可。

## 内容边界

源码中涉及的作品名、格式字段和版本标识用于兼容和说明。角色卡、世界书、预设、地图、专属界面资源、MV 和字幕均未随本仓库提供。导入或另行分发作品时，请核对其来源和授权。独立端的许可不替代原制作组、第三方作者或服务商的授权。
