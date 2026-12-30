# 内置中文字体

这些字体跟随程序离线分发，采用 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/)。每个文件同名的 `-OFL.txt` 保留上游版权声明和完整许可。字体仅作阅读显示，程序不会安装到 Windows 系统目录。

| 阅读器名称 | 上游字体 | 包内文件 |
| --- | --- | --- |
| Noto 宋体 | [Noto Serif SC](https://github.com/google/fonts/tree/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/notoserifsc) | notoserifsc.woff2 |
| Noto 黑体 | [Noto Sans SC](https://github.com/google/fonts/tree/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/notosanssc) | notosanssc.woff2 |
| 霞鹜文楷 | [LXGW WenKai Lite Regular 1.530](https://github.com/lxgw/LxgwWenKai-Lite/releases/tag/v1.530) | wenkai.woff |
| 站酷小薇 | [ZCOOL XiaoWei](https://github.com/google/fonts/tree/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/zcoolxiaowei) | zcoolxiaowei.woff2 |
| 马善政毛笔楷书 | [Ma Shan Zheng](https://github.com/google/fonts/tree/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/mashanzheng) | mashanzheng.woff2 |

使用 FontTools 4.61.1 将 Noto 的两款可变字体提取为 400 字重，另外三款来自原版常规字重。保留全部原始字符映射。霞鹜文楷轻便版只做 WOFF 封装，逐表比对与上游 TTF 一致。缺字由设备的后备字体补足。
