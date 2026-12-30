import { randomInt } from 'node:crypto';
import type { ComfyInspection, ComfySelection } from '../../../core/floor-art.js';
import { ComfyClient } from './client.js';
import { compile, dependencies, isLink, type Prompt } from './graph.js';

type Role = 'positive' | 'negative';
function hint(name: string): Role | undefined {
  if (/negative|负面|负向|反向/i.test(name)) return 'negative';
  if (/positive|正面|正向/i.test(name)) return 'positive';
}

// Work backwards from the actual conditioning sockets. In particular, a
// zeroed copy of the positive conditioning is not a writable negative prompt.
function textFields(output: string, prompt: Prompt, nodes: ReturnType<typeof dependencies>) {
  const roles = new Map<string, Set<Role>>();
  const visited = new Set<string>();
  const pending: [string, Role?][] = [[output]];
  while (pending.length) {
    const [id, role] = pending.pop()!;
    const index = id + '.' + role;
    if (!prompt[id] || visited.has(index)) continue;
    visited.add(index);
    const node = prompt[id];
    if (node.class_type === 'ConditioningZeroOut') continue;
    if (role) {
      const matches = roles.get(id) ?? new Set<Role>();
      matches.add(role);
      roles.set(id, matches);
    }
    for (const [key, value] of Object.entries(node.inputs)) {
      if (isLink(value)) pending.push([value[0], hint(key) ?? role]);
    }
  }
  const fields: ComfyInspection['texts'] = [];
  for (const [id, node] of Object.entries(prompt)) {
    const title = nodes.get(id)?.title || node.class_type;
    const matches = roles.get(id);
    const inferred = matches?.size === 1 ? [...matches][0] : hint(title);
    for (const [key, value] of Object.entries(node.inputs)) {
      if (typeof value !== 'string' || !/^(?:text(?:_[gl]|_?\d+)?|string|prompt|positive|negative|(?:positive|negative)_(?:prompt|text)|(?:clip_[gl]|t5xxl)|value)$/i.test(key)) continue;
      fields.push({ id: id + '.' + key, label: title + ' #' + id + ' · ' + key, role: hint(key) ?? inferred });
    }
  }
  return fields;
}

async function resolveWorkflow(client: ComfyClient, path: string, output?: string, revision?: string) {
  const workflow = await client.load(path);
  if (revision && revision !== workflow.revision)
    throw new Error('所选工作流已在 ComfyUI 中修改，请在「生图设置」中重新检测、选择并保存。');
  const target = output ?? workflow.outputs[0]?.id;
  if (!target) throw new Error('没有找到可用的图片输出，请在工作流中添加「保存图片」或「预览图片」。');
  const nodes = dependencies(workflow, target);
  const metadata = await client.metadata([...nodes.values()].map(node => node.type));
  const { prompt, seeds, models, issues } = compile(nodes, metadata);
  const texts = textFields(target, prompt, nodes);
  if (!texts.length) issues.push('找不到可填写的提示词，请检查文本编码节点或使用 API 格式的工作流。');
  const inspection: ComfyInspection = {
    path, revision: workflow.revision, format: workflow.format, outputs: workflow.outputs, output: target,
    texts, seeds: seeds.length, models, issues: issues.slice(0, 6),
  };
  return { inspection, prompt, seeds };
}

export async function inspectWorkflow(url: string, path: string, output?: string) {
  return (await resolveWorkflow(new ComfyClient(url), path, output)).inspection;
}

const counters = new Map<string, number>();

export async function prepareWorkflow(client: ComfyClient, selection: ComfySelection, style: { prompt: string; negative: string }) {
  const { path, output, positive, negative, revision, merge } = selection;
  const { inspection, prompt, seeds } = await resolveWorkflow(client, path, output, revision);
  if (inspection.issues.length) throw new Error('工作流不可用。' + inspection.issues[0]);
  function apply(field: string, text: string, replace: boolean) {
    if (!inspection.texts.some(item => item.id === field))
      throw new Error('提示词节点不可用，请重新选择工作流中的文本输入。');
    const [id, key] = field.split('.');
    const inputs = prompt[id].inputs;
    const existing = String(inputs[key]).trim();
    const result = replace || !existing ? text : (merge === 'append' ? [existing, text] : [text, existing]).join('\n');
    inputs[key] = result;
    return result;
  }
  const text = apply(positive, style.prompt, merge === 'replace');
  const neg = negative ? apply(negative, style.negative, true) : '';
  for (const item of seeds) {
    const { id, key, mode, value } = item;
    if (selection.seed === 'random' || (selection.seed === 'workflow' && mode === 'randomize')) {
      item.value = randomInt(0, 2 ** 32);
    } else if (selection.seed === 'workflow' && (mode === 'increment' || mode === 'decrement')) {
      const index = revision + '.' + id + '.' + key;
      item.value = counters.get(index) ?? value;
      if (counters.size > 4096) counters.clear();
      counters.set(index, Math.max(0, item.value + (mode === 'increment' ? 1 : -1)));
    }
    prompt[id].inputs[key] = item.value;
  }
  return {
    graph: prompt, output, model: path.replace(/\.json$/i, '') + ' · #' + output,
    seed: seeds.map(s => s.value).join(' / ') || '工作流控制', prompt: text, negative: neg,
  };
}
