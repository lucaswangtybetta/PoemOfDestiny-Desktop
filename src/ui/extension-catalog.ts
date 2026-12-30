import type { ManagedExtensionInfo } from '../core/types';
import { githubRepository } from '../core/extension-source';

interface CatalogEntry {
  name: string;
  author: string;
  repoUrl: string;
  testedVersion: string;
  description: string;
}

export interface ExtensionCatalogEntry extends CatalogEntry {
  testedCommit: string;
}

export interface HelperCatalogEntry extends CatalogEntry {
  communityUrl: string;
}

// 版本和实测范围见 docs/ST_EXTENSION_ROADMAP.md。作者按实测提交的 manifest.json 署名。
export const EXTENSION_CATALOG: readonly ExtensionCatalogEntry[] = [
  {
    name: '龙血玄黄·数据库',
    author: 'Cline · 仓库维护者 AlbusKen',
    repoUrl: 'https://github.com/AlbusKen/shujuku',
    testedVersion: '2.2.2',
    testedCommit: '93dde3eb09f80099a8a218aa4d68293c09f9da71',
    description: '自动填表、同步世界书，支持历史快照与回滚。',
  },
  {
    name: '玉子手机',
    author: 'yuzi52',
    repoUrl: 'https://github.com/yuzi52/st-yuzi-phone',
    testedVersion: '2.4.0',
    testedCommit: '6b8431bf63dfa462b1ae89d9ad576b05ad2785eb',
    description: '私聊、群聊、朋友圈和联系人管理，支持切档恢复。',
  },
  {
    name: '柏宝书',
    author: '柏柏',
    repoUrl: 'https://github.com/baibai-git/ST-BaiBai-Book',
    testedVersion: '1.3.7',
    testedCommit: 'c0ecedb5c84fec74f4f485b14e88e39f39415df9',
    description: '自动补摘、合并与恢复摘要，通过宏和命令检索历史。首次发送前请配置摘要通道。',
  },
  {
    name: '柏宝绘',
    author: '柏柏',
    repoUrl: 'https://github.com/baibai-git/ST-BaiBai-Image',
    testedVersion: '0.3.10',
    testedCommit: '65350fa55077057fff80a38289641513ead2d11a',
    description: '自动生成绘图标签，支持正文配图、重绘和图库管理。',
  },
  {
    name: '智绘姬',
    author: '从前跟你一样',
    repoUrl: 'https://github.com/damoshen123/st-chatu8',
    testedVersion: '3.2.7',
    testedCommit: 'd2e42f527958b95ebbdab15edd2bce93a713f674',
    description: '自动生成绘图提示词，支持多图、重绘和批量导出。',
  },
  {
    name: '柚月の记忆',
    author: 'Tienchi',
    repoUrl: 'https://github.com/gaigai315/yuzuki-Memory',
    testedVersion: '1.3.2',
    testedCommit: '1aae887e9aa4ec41cb4663b870bf8eb77f47747f',
    description: '管理记忆表格、主支线总结和人物关系，支持备份与回滚。',
  },
];

// 此仓库发布更新信息和公告，不能交给 ST 扩展安装器。
export const HELPER_CATALOG: readonly HelperCatalogEntry[] = [
  {
    name: '双马尾插件',
    author: 'xxs-ddc',
    repoUrl: 'https://github.com/xxs-ddc/st-4a-guard',
    communityUrl: 'https://discord.com/channels/1134557553011998840/1570292892340322344',
    testedVersion: '5.1.2',
    description: '全局助手脚本，支持改写 ST 请求、查看日志与保存设置。',
  },
];

// 有明确下载来源时不能用包内自报的主页覆盖来源，也不能凭同名判断已安装。
export function findInstalledExtension(
  entry: ExtensionCatalogEntry,
  extensions: readonly ManagedExtensionInfo[],
): ManagedExtensionInfo | undefined {
  const repository = githubRepository(entry.repoUrl);
  if (!repository) return;
  return extensions.find(extension => {
    const source = extension.repoUrl || extension.downloadUrl || extension.homePage;
    return githubRepository(source) === repository;
  });
}
