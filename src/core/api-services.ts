// Both the writer and the prompt planner store an endpoint, never a provider's credentials here.
export const services = [
  { id: 'deepseek', name: 'DeepSeek', url: 'https://api.deepseek.com' },
  { id: 'gemini', name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { id: 'claude', name: 'Claude', url: 'https://api.anthropic.com/v1' },
  { id: 'gpt', name: 'GPT · OpenAI', url: 'https://api.openai.com/v1' },
] as const;
export type Service = typeof services[number]['id'] | 'custom';

export function serviceOf(address: string): Service {
  const base = address.trim().replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/i, '');
  const match = services.find(s => base === s.url ||
    base + '/v1' === s.url || (s.id === 'deepseek' && s.url + '/v1' === base));
  return match?.id ?? 'custom';
}

export function modelName(value: string, baseUrl: string) {
  const name = value.trim();
  return serviceOf(baseUrl) === 'gemini' ? name.replace(/^models\//, '') : name;
}
