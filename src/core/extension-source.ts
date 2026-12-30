import { githubRepository as parseGitHubRoot } from './update-check.js';

// Git 安装会保存规范的仓库地址，直链 ZIP 则只保留下载地址。
// 将扩展专用链接还原为仓库根地址，再沿用项目更新器的校验。此结果只用于识别已安装来源。
export function githubRepository(source?: string): string | undefined {
  if (!source) return;
  try {
    const url = new URL(source);
    if (url.hostname === 'codeload.github.com') {
      const archive = url.pathname.match(/^(\/[^/]+\/[^/]+)\/zip\/.+$/);
      if (!archive) return;
      url.hostname = 'github.com';
      url.pathname = archive[1];
    } else {
      if (url.hostname === 'www.github.com') url.hostname = 'github.com';
      url.pathname = url.pathname.replace(/^(\/[^/]+\/[^/]+)\/(?:tree\/.+|releases\/tag\/.+|archive\/.+\.zip)$/, '$1');
    }
    url.search = '';
    url.hash = '';
    const repo = parseGitHubRoot(url.href.toLowerCase());
    if (repo) return `${repo.owner}/${repo.repo}`;
  } catch {
    return;
  }
}
