import { outputId } from '../settings.js';

type Inputs = Record<string, unknown>;
type Definition = [string | unknown[], { default?: unknown; options?: unknown[]; forceInput?: boolean; control_after_generate?: boolean }?];
type Kind = 'required' | 'optional';
export type NodeInfo = {
  input: Partial<Record<Kind, Record<string, Definition>>>;
  input_order?: Partial<Record<Kind, string[]>>;
};
export type Prompt = Record<string, { class_type: string; inputs: Inputs }>;
type Socket = { name: string; type?: string; link?: string | number | null; widget?: unknown };
type EditorNode = {
  id: string | number; type: string; title?: string; mode?: number;
  inputs?: Socket[]; outputs?: { type?: string }[]; widgets_values?: unknown[] | Inputs;
};
type Link = [string, number];
type Entry = {
  id: string; type: string; title: string; inputs: Inputs;
  editor?: EditorNode;
};
const invalid = '工作流格式无法识别，请在 ComfyUI 中重新保存或导出 API 格式 JSON。';
const outputLabels = new Map([['SaveImage', '保存图片'], ['PreviewImage', '预览图片']]);

export function isLink(value: unknown): value is Link {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && Number.isInteger(value[1]);
}

function editorEntries(nodes: EditorNode[], links: unknown[]) {
  const sources = new Map<string, Link>();
  for (const link of links) {
    const row = link as { id: number; origin_id: number; origin_slot: number };
    const [id, source, slot] = Array.isArray(link) ? link : [row.id, row.origin_id, row.origin_slot];
    sources.set(String(id), [String(source), slot]);
  }
  return nodes.map(node => {
    const inputs: Inputs = Object.create(null);
    for (const socket of node.inputs ?? []) {
      if (socket.link != null) inputs[socket.name] = sources.get(String(socket.link));
    }
    return { id: String(node.id), type: node.type, title: node.title ?? '', inputs, editor: node };
  });
}

export function parseWorkflow(document: unknown) {
  if (!document || typeof document !== 'object') throw new Error(invalid);
  const doc = document as { nodes?: EditorNode[]; links?: unknown[]; prompt?: Prompt };
  const editor = Array.isArray(doc.nodes) && Array.isArray(doc.links);
  const rows: Entry[] = editor ? editorEntries(doc.nodes!, doc.links!) :
    Object.entries(doc.prompt ?? doc as Prompt).flatMap(([id, node]) => {
      if (typeof node?.class_type !== 'string' || !node.inputs || typeof node.inputs !== 'object') return [];
      const meta = (node as { _meta?: { title?: string } })._meta;
      return [{ id, type: node.class_type, inputs: node.inputs, title: meta?.title ?? '' }];
    });
  if (!rows.length || rows.length > 4096) throw new Error(invalid);
  const entries = new Map<string, Entry>();
  const outputs: { id: string; label: string }[] = [];
  for (const row of rows) {
    if (entries.has(row.id) || typeof row.type !== 'string' || !outputId.safeParse(row.id).success) throw new Error(invalid);
    row.title = typeof row.title === 'string' ? row.title.trim().slice(0, 100) : '';
    entries.set(row.id, row);
    const label = outputLabels.get(row.type);
    if (label && !row.editor?.mode) outputs.push({ id: row.id, label: (row.title || label) + ' #' + row.id });
  }
  return { entries, outputs, format: editor ? 'editor' as const : 'api' as const };
}

export type Workflow = ReturnType<typeof parseWorkflow> & { revision: string; path: string };

// Restrict the queued prompt to the selected image's dependencies. A video,
// unrelated output or another image branch must not run just because it was saved.
export function dependencies(workflow: Workflow, output: string) {
  if (!workflow.outputs.some(o => o.id === output)) throw new Error('图片输出已变化，请重新选择工作流和输出。');
  const nodes = new Map<string, Entry>();
  function resolve(value: unknown): unknown {
    const seen = new Set<string>();
    while (isLink(value)) {
      const [id, slot] = value;
      const node = workflow.entries.get(id);
      if (!node || seen.has(id)) throw new Error('工作流包含无效连线，请在 ComfyUI 中检查节点。');
      seen.add(id);
      const editor = node.editor;
      if (!editor) return value;
      if (editor.mode === 2) return undefined;
      if (editor.type === 'PrimitiveNode') return Array.isArray(editor.widgets_values) ? editor.widgets_values[0] : undefined;
      if (editor.type === 'Reroute') { value = Object.values(node.inputs)[0]; continue; }
      if (editor.mode !== 4) return value;
      const type = editor.outputs?.[slot]?.type;
      const candidates = editor.inputs?.filter(s => s.link != null && s.type === type);
      const socket = candidates?.find(s => s === editor.inputs?.[slot]) ?? candidates?.[0];
      if (!socket) throw new Error('无法解析旁路节点 #' + id + '，请在 ComfyUI 中另存为 API 格式。');
      value = node.inputs[socket.name];
    }
    return value;
  }
  const queue = [output];
  while (queue.length) {
    const id = queue.pop()!;
    if (nodes.has(id)) continue;
    const entry = workflow.entries.get(id)!;
    const inputs: Inputs = Object.create(null);
    for (const [key, raw] of Object.entries(entry.inputs)) {
      if (id === output && key === 'filename_prefix') continue;
      const value = resolve(raw);
      if (value !== undefined) inputs[key] = value;
      if (isLink(value)) queue.push(value[0]);
    }
    nodes.set(id, { ...entry, inputs });
  }
  return nodes;
}

function widget(kind: Definition[0]) {
  return Array.isArray(kind) || ['INT', 'FLOAT', 'BOOLEAN', 'STRING', 'COMBO'].includes(kind);
}
const controls = new Set(['fixed', 'increment', 'decrement', 'randomize']);
const modelKey = /^(?:ckpt|unet|vae|lora|clip|model|control_net|style_model|upscale_model|diffusion_model|gligen)_name\d*$/;

export function compile(nodes: Map<string, Entry>, info: Map<string, NodeInfo>) {
  const prompt: Prompt = Object.create(null);
  const issues = new Set<string>();
  const seeds: { id: string; key: string; mode: string; value: number }[] = [];
  let models = 0;
  for (const { id, type, inputs: supplied, editor } of nodes.values()) {
    const schema = info.get(type);
    if (!schema) { issues.add('缺少节点 ' + type.slice(0, 90) + ' #' + id); continue; }
    const inputs = { ...supplied };
    prompt[id] = { class_type: type, inputs };
    const values = editor?.widgets_values ?? [];
    let index = 0;
    for (const group of ['required', 'optional'] as const) {
      const fields = schema.input[group] ?? {};
      const keys = schema.input_order?.[group] ?? Object.keys(fields);
      for (const key of keys) {
        const definition = fields[key];
        if (!Array.isArray(definition)) continue;
        const [kind, options] = definition;
        const linked = isLink(inputs[key]);
        const socket = editor?.inputs?.find(s => s.name === key);
        const seed = (key === 'seed' || key === 'noise_seed') && kind === 'INT';
        let mode = 'fixed';
        if (editor && widget(kind) && !options?.forceInput && (!socket || socket.widget)) {
          // A converted (linked) widget can still occupy a serialized slot.
          // Its connection wins over the saved widget value.
          const saved = Array.isArray(values) ? values[index++] : values[key];
          if (!Object.hasOwn(inputs, key) && (saved !== undefined || group === 'required')) {
            inputs[key] = saved ?? options?.default;
          }
          if (Array.isArray(values) && (seed || options?.control_after_generate) && controls.has(String(values[index]))) {
            mode = String(values[index++]);
          }
        }
        if (type === 'SaveImage' && key === 'filename_prefix') continue;
        if (linked) continue;
        const value = inputs[key];
        if (value == null) {
          if (group === 'required' && kind !== 'COMFY_AUTOGROW_V3') issues.add('节点 #' + id + ' 缺少输入 ' + key);
          continue;
        }
        if (seed && typeof value === 'number') seeds.push({ id, key, mode, value });
        if (modelKey.test(key)) {
          models++;
          const choices = Array.isArray(kind) ? kind : options?.options;
          if (Array.isArray(choices) && !choices.includes(value)) {
            issues.add('节点 #' + id + ' 缺少模型 ' + String(value).slice(0, 110));
          }
        }
        if (editor && ((kind === 'INT' || kind === 'FLOAT') && typeof value !== 'number' ||
            kind === 'BOOLEAN' && typeof value !== 'boolean' || kind === 'STRING' && typeof value !== 'string')) {
          issues.add('节点 #' + id + ' 的 ' + key + ' 无法转换，请另存为 API 格式');
        }
      }
    }
  }
  return { prompt, issues: [...issues], seeds, models };
}
