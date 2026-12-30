import { serviceOf } from '../core/api-services.js';

// Anthropic's model catalog uses the native headers even when completions
// are requested through the OpenAI compatibility layer.
export function providerHeaders(baseUrl: string, secret = '', listing = false): Record<string, string> {
  const key = secret.trim().replace(/^Bearer\s+/i, '');
  if (!key) return {};
  if (listing && serviceOf(baseUrl) === 'claude')
    return { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  return { Authorization: 'Bearer ' + key };
}

// Catalogs returned by private gateways can use either a data or a models array.
export function modelIds(payload: unknown, secret = '', maxLength = 256) {
  const list = payload as { data?: unknown; models?: unknown };
  const rows: unknown[] = Array.isArray(payload) ? payload : Array.isArray(list?.data) ? list.data :
    Array.isArray(list?.models) ? list.models : [];
  const key = secret.trim().replace(/^Bearer\s+/i, '');
  const ids = new Set<string>();
  for (const row of rows) {
    const entry = row as { id?: unknown; name?: unknown };
    const raw = typeof row === 'string' ? row : entry?.id ?? entry?.name;
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || id.length > maxLength || /[\x00-\x1f\x7f]/.test(id)) continue;
    if (key && (id === key || id.includes('Bearer ' + key) || (key.length >= 8 && id.includes(key)))) continue;
    ids.add(id);
    if (ids.size >= 5000) break;
  }
  return [...ids].sort();
}
