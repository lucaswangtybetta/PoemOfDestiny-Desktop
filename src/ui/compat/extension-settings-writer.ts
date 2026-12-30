import { callAppTool, type AppRpcClient } from '../app-rpc';
import { stableStringify } from '../stable-json';

type Settings = Record<string, unknown>;

// 防抖保存替换完整对象，REST 只提交请求中的扩展键。两者共用队列，避免大分片晚到覆盖新设置。
export function createExtensionSettingsWriter(target: Settings) {
  let tail = Promise.resolve();
  const pending = new Set<Map<string, string>>();
  return (app: AppRpcClient, patch?: Settings) => {
    // 入队时记录本地值。等待前一批分片时，助手也可能再次修改同一个扩展。
    const before = new Map(Object.keys(patch ?? {}).map(key => [key, stableStringify(target[key])]));
    if (patch) pending.add(before);
    const save = tail.then(async () => {
      const jsonText = JSON.stringify(patch ?? target);
      let payload: { jsonText: string } | { uploadId: string } = { jsonText };
      if (jsonText.length > 240_000) {
        const size = 220_000;
        const totalChunks = Math.ceil(jsonText.length / size);
        const uploadId = `extset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        for (let i = 0; i < totalChunks; i += 1) {
          const chunk = await callAppTool(app, 'story_app_upload_chunk', {
            uploadId, chunkIndex: i, totalChunks, data: jsonText.slice(i * size, (i + 1) * size),
          });
          if (chunk.isError || chunk.structuredContent?.uploadId !== uploadId || chunk.structuredContent.received !== i + 1) {
            throw new Error('扩展设置分片未确认');
          }
        }
        payload = { uploadId };
      }
      const result = await callAppTool(app, 'story_app_save_extension_settings', { ...payload, replace: !patch });
      if (result.isError || result.structuredContent?.ok !== true) throw new Error('扩展设置保存失败');
      // 保留全局对象身份及等待回执期间脚本刚写入的值。失败时绝不让新值出现在读取结果里。
      if (patch) {
        for (const [key, value] of Object.entries(patch)) {
          const previous = before.get(key);
          const next = stableStringify(value);
          if (stableStringify(target[key]) !== previous || next === previous) continue;
          target[key] = value;
          // 后续 REST 写入仍可覆盖前序回执，不能把队列自身的更新误判成助手手改。
          for (const queued of pending) {
            if (queued.has(key) && queued.get(key) === previous) queued.set(key, next);
          }
        }
      }
    }).finally(() => pending.delete(before));
    tail = save.catch(() => {});
    return save;
  };
}
