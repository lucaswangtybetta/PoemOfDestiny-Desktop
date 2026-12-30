import { z } from 'zod';
import type { ManagedExtensionInfo } from '../../core/types.js';
import type { ActionContext } from './context.js';
import { APP_ONLY_META } from './registry.js';
import { assertJsonTextByteLimit, type ConsumeUpload } from './uploads.js';

type Dependencies = Pick<ActionContext, 'registerAppAction' | 'storage'>;

// 扩展设置随卡片脚本读写；扩展包的安装、更新和启停由存储层提供操作。
export function registerExtensionActions(deps: Dependencies, consumeUploadPayload: ConsumeUpload) {
  const { registerAppAction, storage } = deps;

  registerAppAction(
    'story_app_get_extension_settings',
    {
      title: 'Read Persisted SillyTavern Extension Settings',
      description: 'Reads persisted extension-settings.json (supports paged chunks for large extension payloads).',
      inputSchema: {
        offset: z.number().int().nonnegative().optional(),
        chunkSize: z.number().int().min(16384).max(262144).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ offset, chunkSize }) => {
      const settings = storage.getExtensionSettings();
      const json = JSON.stringify(settings);
      if (offset === undefined && json.length <= 96 * 1024) {
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { ok: true, settings, totalBytes: json.length },
        };
      }
      const start = offset ?? 0;
      const size = chunkSize ?? 96 * 1024;
      const end = Math.min(start + size, json.length);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          ok: true,
          chunk: json.slice(start, end),
          next: end < json.length ? end : null,
          totalLength: json.length,
        },
      };
    },
  );

  registerAppAction(
    'story_app_save_extension_settings',
    {
      title: 'Persist SillyTavern Extension Settings',
      description: 'Persists SillyTavern.getContext().extensionSettings changes triggered by saveSettingsDebounced().',
      inputSchema: {
        patch: z.record(z.string(), z.unknown()).optional(),
        jsonText: z.string().optional(),
        uploadId: z.string().optional(),
        replace: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({ patch, jsonText, uploadId, replace }) => {
      let payload: Record<string, unknown>;
      if (uploadId) {
        const parsed = JSON.parse(consumeUploadPayload(uploadId));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('extensionSettings 载荷必须是对象');
        }
        payload = parsed as Record<string, unknown>;
      } else if (jsonText !== undefined) {
        const parsed = JSON.parse(assertJsonTextByteLimit(jsonText));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('extensionSettings 载荷必须是对象');
        }
        payload = parsed as Record<string, unknown>;
      } else {
        payload = patch ?? {};
      }
      const saved = storage.saveExtensionSettings(payload, Boolean(replace));
      return {
        content: [{ type: 'text', text: `saved ${Object.keys(payload).length} extension setting keys` }],
        structuredContent: { ok: true, keyCount: Object.keys(saved).length },
      };
    },
  );

  registerAppAction(
    'story_app_managed_extension',
    {
      title: 'Manage Native ST Third-Party Extensions',
      description: 'Lists, installs (.zip, raw files, or remote HTTPS Git/ZIP/JS URLs), checks/applies updates, toggles, deletes, or loads multi-file module graphs and static assets for managed native ST third-party extensions.',
      inputSchema: {
        action: z.enum([
          'list',
          'toggle',
          'readAsset',
          'installZip',
          'installFiles',
          'delete',
          'installUrl',
          'checkUpdate',
          'update',
          'readModules',
          'readFile',
        ]),
        id: z.string().optional(),
        enabled: z.boolean().optional(),
        assetKind: z.enum(['js', 'css']).optional(),
        offset: z.number().int().nonnegative().optional(),
        chunkSize: z.number().int().min(32768).max(262144).optional(),
        filename: z.string().optional(),
        zipBase64: z.string().optional(),
        uploadId: z.string().optional(),
        url: z.string().optional(),
        branch: z.string().optional(),
        catalogCommit: z.string().regex(/^[0-9a-f]{40}$/i).optional(),
        all: z.boolean().optional(),
        relPath: z.string().optional(),
        files: z
          .array(
            z.object({
              name: z.string(),
              content: z.string(),
              encoding: z.enum(['utf8', 'base64']).optional(),
            }),
          )
          .optional(),
      },
      _meta: APP_ONLY_META,
    },
    async ({
      action,
      id,
      enabled,
      assetKind,
      offset,
      chunkSize,
      filename,
      zipBase64,
      uploadId,
      url,
      branch,
      catalogCommit,
      all,
      relPath,
      files,
    }) => {
      if (action === 'list') {
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { ok: true, extensions: storage.listManagedExtensions() },
        };
      }
      if (action === 'installZip') {
        const payload = uploadId ? consumeUploadPayload(uploadId) : (zipBase64 ?? '');
        const { info, warning } = storage.installManagedExtensionZip(payload, filename || 'extension.zip');
        return {
          content: [{ type: 'text', text: `installed ${info.id}` }],
          structuredContent: {
            ok: true,
            installed: info,
            warning,
            extensions: storage.listManagedExtensions(),
          },
        };
      }
      if (action === 'installFiles') {
        const resolvedFiles = uploadId
          ? (JSON.parse(consumeUploadPayload(uploadId)) as Array<{ name: string; content: string; encoding?: 'utf8' | 'base64' }>)
          : (files ?? []);
        const { info, warning } = storage.installManagedExtensionFiles(resolvedFiles, filename || 'custom-extension');
        return {
          content: [{ type: 'text', text: `installed ${info.id}` }],
          structuredContent: {
            ok: true,
            installed: info,
            warning,
            extensions: storage.listManagedExtensions(),
          },
        };
      }
      if (action === 'installUrl') {
        if (!url || !url.trim()) {
          throw new Error('请输入扩展仓库地址或直链 URL');
        }
        const { info, warning } = await storage.installManagedExtensionFromUrl(url.trim(), {
          branch: branch?.trim() || undefined,
          catalogCommit,
        });
        return {
          content: [{ type: 'text', text: `installed ${info.id}` }],
          structuredContent: {
            ok: true,
            installed: info,
            warning,
            extensions: storage.listManagedExtensions(),
          },
        };
      }
      if (action === 'checkUpdate') {
        const checks = await storage.checkManagedExtensionUpdates(id?.trim() || undefined);
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { ok: true, checks },
        };
      }
      if (action === 'update') {
        const updated: ManagedExtensionInfo[] = [];
        const errors: string[] = [];
        if (all) {
          const checks = await storage.checkManagedExtensionUpdates();
          const targets = checks.filter((c) => c.hasUpdate).map((c) => c.id);
          for (const targetId of targets) {
            try {
              updated.push(await storage.updateManagedExtension(targetId));
            } catch (err) {
              errors.push(`${targetId}: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
          if (targets.length > 0 && updated.length === 0 && errors.length > 0) {
            throw new Error(`批量更新失败: ${errors.join('；')}`);
          }
        } else {
          if (!id || !id.trim()) throw new Error('缺少扩展 ID');
          updated.push(await storage.updateManagedExtension(id.trim()));
        }
        return {
          content: [{ type: 'text', text: `updated ${updated.length}` }],
          structuredContent: {
            ok: true,
            updated,
            ...(errors.length > 0 ? { errors } : {}),
            extensions: storage.listManagedExtensions(),
          },
        };
      }
      if (action === 'readModules') {
        if (!id || !id.trim()) throw new Error('缺少扩展 ID');
        const bundle = storage.getManagedExtensionModuleBundle(id.trim());
        if (!bundle) {
          return { isError: true, content: [{ type: 'text', text: `找不到托管扩展: ${id}` }] };
        }
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: {
            ok: true,
            id: bundle.info.id,
            info: bundle.info,
            entryJsFile: bundle.entryJsFile,
            modules: bundle.modules,
            css: bundle.css,
          },
        };
      }
      if (action === 'readFile') {
        if (!id || relPath === undefined) {
          return {
            isError: true,
            content: [{ type: 'text', text: '缺少扩展 ID 或文件路径' }],
            structuredContent: { ok: false, badRequest: true, status: 400, error: '缺少扩展 ID 或文件路径' },
          };
        }
        try {
          const file = storage.readManagedExtensionStaticFile(id, relPath);
          if (!file) {
            return {
              content: [{ type: 'text', text: 'not found' }],
              structuredContent: { ok: false, notFound: true, status: 404 },
            };
          }
          return {
            content: [{ type: 'text', text: 'ok' }],
            structuredContent: {
              ok: true,
              mimeType: file.mimeType,
              encoding: file.encoding,
              content: file.content,
            },
          };
        } catch (err) {
          const isTraversal =
            Boolean(err && typeof err === 'object') &&
            ((err as { statusCode?: unknown }).statusCode === 400 ||
              (err as { name?: unknown }).name === 'ManagedExtensionPathTraversalError');
          const msg = err instanceof Error ? err.message : String(err);
          if (isTraversal) {
            return {
              isError: true,
              content: [{ type: 'text', text: msg }],
              structuredContent: { ok: false, badRequest: true, status: 400, error: msg },
            };
          }
          throw err;
        }
      }
      if (action === 'delete') {
        if (!id) throw new Error('缺少扩展 ID');
        const deleted = storage.deleteManagedExtension(id);
        return {
          content: [{ type: 'text', text: deleted ? `deleted ${id}` : 'not found' }],
          structuredContent: { ok: true, deleted, extensions: storage.listManagedExtensions() },
        };
      }
      if (action === 'toggle') {
        if (!id) throw new Error('缺少扩展 ID');
        if (!storage.listManagedExtensions().some(item => item.id === id)) {
          throw new Error('扩展已移除或不可用，请刷新列表');
        }
        const prev = storage.getConfig().managedExtensions ?? {};
        const next = { ...prev, [id]: { enabled: Boolean(enabled) } };
        storage.saveConfig({ managedExtensions: next });
        return {
          content: [{ type: 'text', text: `extension ${id} ${enabled ? 'enabled' : 'disabled'}` }],
          structuredContent: { ok: true, extensions: storage.listManagedExtensions() },
        };
      }
      if (!id) throw new Error('缺少扩展 ID');
      const bundle = storage.getManagedExtensionAssets(id);
      if (!bundle) {
        return { isError: true, content: [{ type: 'text', text: `找不到托管扩展: ${id}` }] };
      }
      const text = assetKind === 'css' ? bundle.css : bundle.js;
      const start = offset ?? 0;
      const size = chunkSize ?? 196608;
      const end = Math.min(start + size, text.length);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          ok: true,
          id: bundle.info.id,
          assetKind: assetKind ?? 'js',
          chunk: text.slice(start, end),
          next: end < text.length ? end : null,
          totalLength: text.length,
        },
      };
    },
  );
}
