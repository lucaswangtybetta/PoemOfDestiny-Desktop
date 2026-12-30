// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { callAppTool, type AppRpcClient } from '../app-rpc';
import { defaultComfyStyle, hasPlaceholderStyle, type ArtProfile, type ArtAsset, type ArtScope } from '../../core/floor-art';

// The reader can serve a new UI before its long-running backend is restarted.
// Supply the original defaults on this path too, including after a reset.
export function withComfyDefaults(profile: ArtProfile): ArtProfile {
  if (profile.comfyDefaults) return profile;
  const { settings } = profile;
  const repair = profile.inherited && hasPlaceholderStyle(settings.comfyui);
  return {
    ...profile, comfyDefaults: defaultComfyStyle,
    settings: repair ? { ...settings, comfyui: { ...settings.comfyui, ...defaultComfyStyle } } : settings,
  };
}

export const changedCharacters = 'reader:characters-changed';

export async function artRequest<T>(app: AppRpcClient, request: Record<string, unknown>): Promise<T> {
  const response = await callAppTool(app, 'story_app_floor_art', { request }, { timeout: 75000 });
  const result = response.structuredContent;
  if (response.isError || !result || !('result' in result)) {
    const item = response.content?.find(c => c.type === 'text');
    throw new Error(item?.type === 'text' ? item.text : '没有读到生图数据，请刷新后重试。');
  }
  if (request.op === 'buildCharacter' || request.op === 'saveCard' || request.op === 'removeCard')
    window.dispatchEvent(new Event(changedCharacters));
  return result.result as T;
}

// The inline picture and zoom dialog can overlap. Reuse the same original for
// that brief transition. Keep the cache scoped to one authenticated reader.
const originals = new WeakMap<AppRpcClient, Map<string, Promise<ArtAsset>>>();
export function originalArt(app: AppRpcClient, scope: ArtScope, ref: string, id: string) {
  let cache = originals.get(app);
  if (!cache) { cache = new Map(); originals.set(app, cache); }
  const key = JSON.stringify([scope.cardId, scope.chatSlot, ref, id]);
  const known = cache.get(key);
  if (known) return known;
  const pending = artRequest<ArtAsset>(app, { op:'asset', cardId:scope.cardId, chatSlot:scope.chatSlot, ref, id, thumb:false });
  cache.set(key, pending);
  const remove = () => { if (cache.get(key) === pending) cache.delete(key); };
  void pending.then(asset => {
    if (asset.url.length > 8_000_000) remove();
    else setTimeout(remove, 20000);
  }, remove);
  while (cache.size > 3) cache.delete(cache.keys().next().value!);
  return pending;
}

export function artError(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  // A running service may predate this UI. Normalize only its known setup
  // diagnostics, leaving user-written prompts, story text and card names alone.
  if (message.includes('生图参数不兼容')) return '默认生图参数无效，请检查生图设置。';
  if (message.includes('缺少有效的占位区')) return '默认编排缺少有效的占位区，请检查生图提示词。';
  if (message.includes('编排不完整') && !message.includes('默认编排')) return '默认编排不完整，请检查条目和顺序。';
  if (message.startsWith('无法启动绘图服务')) return '无法启动绘图服务，请检查 Python 和本机生图模块。';
  if (message.includes('生图模块或 Python 依赖')) return '未找到默认生图模块或 Python 依赖，请检查生图目录、requests 和 Pillow。';
  if (message.includes('invalid_type') || message.includes('too_big') || message.includes('"path"')) {
    return '参数格式有误，请检查接口地址、文本长度和图片尺寸。';
  }
  return message && message.length < 300 ? message : '请求没有成功，请检查本机酒馆连接。';
}
