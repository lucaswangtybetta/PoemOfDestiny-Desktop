import { describe, expect, it } from 'vitest';
import { parseExtensionInstallUrl } from '../src/core/ext-installer.js';
import type { ManagedExtensionInfo } from '../src/core/types.js';
import { EXTENSION_CATALOG, HELPER_CATALOG, findInstalledExtension } from '../src/ui/extension-catalog.js';

const entry = EXTENSION_CATALOG[0];
const installed: ManagedExtensionInfo = {
  id: 'renamed-package', displayName: entry.name, version: '1', jsFile: 'index.js', enabled: false, sizeBytes: 100,
};

describe('extension catalog', () => {
  it('gives each tested package a unique installable repository and keeps assistant scripts separate', () => {
    const repos = new Set<string>();
    for (const item of EXTENSION_CATALOG) {
      const source = parseExtensionInstallUrl(item.repoUrl);
      expect(source.kind).toBe('git');
      expect(source.repoUrl).toBe(item.repoUrl);
      expect(source.github).toBeDefined();
      expect(source.branch).toBeUndefined();
      expect(item.testedCommit).toMatch(/^[a-f0-9]{40}$/);
      repos.add(item.repoUrl.toLowerCase());
    }
    expect(repos.size).toBe(EXTENSION_CATALOG.length);
    for (const helper of HELPER_CATALOG) {
      expect(repos.has(helper.repoUrl.toLowerCase())).toBe(false);
      expect(new URL(helper.communityUrl).protocol).toBe('https:');
    }
    for (const item of [...EXTENSION_CATALOG, ...HELPER_CATALOG]) {
      expect(item.author.trim()).toBeTruthy();
      expect(item.testedVersion.trim()).toBeTruthy();
      expect(new URL(item.repoUrl).origin).toBe('https://github.com');
    }
  });

  it('recognizes disabled, renamed and manually downloaded copies of the same repository', () => {
    const repo = entry.repoUrl;
    for (const source of [
      { repoUrl: repo.toUpperCase() + '.git/' },
      { homePage: repo + '/tree/main' },
      { downloadUrl: repo + '/archive/refs/heads/main.zip' },
      { downloadUrl: repo.replace('github.com', 'codeload.github.com') + '/zip/' + entry.testedCommit },
    ]) {
      const extension = { ...installed, displayName: 'Modified title', ...source };
      expect(findInstalledExtension(entry, [extension])).toBe(extension);
    }
  });

  it('does not match by display name, a lookalike host, or a fork claiming the original homepage', () => {
    const repo = entry.repoUrl;
    const matches = [
      installed,
      { ...installed, repoUrl: repo + '-other' },
      { ...installed, repoUrl: repo.replace('github.com', 'github.com.example.org') },
      { ...installed, repoUrl: repo.replace('https://', 'https://user@') },
      { ...installed, repoUrl: repo.replace(/github\.com\/[^/]+/, 'github.com/fork'), homePage: repo },
      { ...installed, downloadUrl: 'https://example.org/archive.zip', homePage: repo },
    ];
    expect(findInstalledExtension(entry, matches)).toBeUndefined();
  });
});
