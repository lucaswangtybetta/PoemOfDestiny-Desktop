import { parse, type AnyNode, type MemberExpression } from 'acorn';
import { ancestor } from 'acorn-walk';

function property(node: MemberExpression) {
  if (!node.computed && node.property.type === 'Identifier') return node.property.name;
  if (node.computed && node.property.type === 'Literal') return node.property.value;
}

// 对托管的 ST 模块，侧栏就是酒馆页面。只适配模块里的窗口读取和 URL 基址，
// 不改浏览器 Window、宿主通信、卡片 iframe 或插件自己创建的子窗口。
export function collectExtensionFrameEdits(source: string, origin: string) {
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  if (typeof window === 'undefined') return edits;
  const embedded = window.parent !== window;
  const needsBase = !/^https?:$/i.test(window.location?.protocol ?? '');
  const temporaryPage = embedded && /^(?:blob|about):$/.test(window.location?.protocol ?? '');
  if (!(temporaryPage && source.includes('reload')) &&
      !(embedded && /\b(?:window|self)\b/.test(source) && /\b(?:parent|top)\b/.test(source)) &&
      !(needsBase && source.includes('URL') && source.includes('location'))) return edits;

  try {
    const program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
    // 有的宿主探测会从 let frame = window 开始逐层读取 frame.parent。
    // 仅记录显式窗口别名，运行时还要确认对象身份，避免改动普通树节点的 parent。
    const candidates = new Set(['window', 'self']);
    ancestor(program, {
      VariableDeclarator(node) {
        if (node.id.type === 'Identifier' && node.init?.type === 'Identifier' && node.init.name === 'window') {
          candidates.add(node.id.name);
        }
      },
      MemberExpression(node, _, ancestors) {
        if (!embedded || node.object.type !== 'Identifier' || !candidates.has(node.object.name)) return;
        const key = property(node);
        if (key !== 'parent' && key !== 'top') return;
        const owner = ancestors.at(-2) as AnyNode | undefined;
        if ((owner?.type === 'AssignmentExpression' && owner.left === node) ||
            owner?.type === 'UpdateExpression' || (owner?.type === 'UnaryExpression' && owner.operator === 'delete') ||
            (owner?.type === 'CallExpression' && owner.callee === node) ||
            (owner?.type === 'MemberExpression' && property(owner) === 'postMessage')) return;
        edits.push({ start: node.start, end: node.end,
          replacement: '(' + node.object.name + ' === globalThis ? globalThis : ' + source.slice(node.start, node.end) + ')' });
      },
      CallExpression(node) {
        // blob 的创建页可能早已卸载，reload 会直接进入浏览器错误页。
        // 宿主没有重建侧栏的 API，普通的内容刷新也无法重启常驻扩展。
        if (!temporaryPage || node.arguments.length || node.callee.type !== 'MemberExpression' ||
            property(node.callee) !== 'reload') return;
        const obj = node.callee.object;
        const bare = obj.type === 'Identifier' && obj.name === 'location';
        if (!bare && !(obj.type === 'MemberExpression' && property(obj) === 'location' &&
            obj.object.type === 'Identifier' && obj.object.name === 'window')) return;
        const check = bare ? 'location === globalThis.location' : 'window === globalThis';
        edits.push({ start: node.start, end: node.end,
          replacement: '(' + check + ' ? void globalThis.toastr?.warning?.("扩展请求刷新，请关闭并重新打开酒馆侧栏以生效。") : ' +
            source.slice(node.start, node.end) + ')' });
      },
      NewExpression(node) {
        if (!needsBase || node.callee.type !== 'Identifier' || node.callee.name !== 'URL') return;
        // 也有扩展先用 new URL(host()?.location?.href) 检测是否能加载宿主模块。
        // 只替换当前页面的地址，保留其他窗口的地址和访问器的求值次数。
        const arg = node.arguments.length === 1 ? node.arguments[0] : node.arguments[1];
        const base = arg?.type === 'ChainExpression' ? arg.expression : arg;
        if (base?.type !== 'MemberExpression') return;
        const key = property(base);
        if (key !== 'href' && !(key === 'origin' && node.arguments.length > 1)) return;
        const obj = base.object;
        if (!(obj.type === 'Identifier' && obj.name === 'location') &&
            !(obj.type === 'MemberExpression' && property(obj) === 'location')) return;
        // 使用插入点，保留同一区间内的 window.parent 等改写。
        edits.unshift({ start: arg.start, end: arg.start,
          replacement: '((value)=>value===globalThis.location.' + key + '?' + JSON.stringify(new URL('/', origin).href) + ':value)(' });
        edits.push({ start: arg.end, end: arg.end, replacement: ')' });
      },
    });
  } catch {
    // 无法解析的源码交给原加载器，不能按字符串全局替换。
    return [];
  }
  return edits;
}
