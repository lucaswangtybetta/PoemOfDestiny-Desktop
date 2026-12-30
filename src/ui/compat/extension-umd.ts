import { parse, type AnyNode, type Expression, type TemplateLiteral } from 'acorn';
import { ancestor } from 'acorn-walk';

const globals = new Set(['window', 'globalThis', 'self', 'global', 'module', 'exports', 'define', 'require']);
const roots = new Set(['window', 'globalThis', 'self', 'global']);

// 仅接受同一全局导出的回退链。返回值是一个已验证的标识符或 JSON 字符串。
function exportKey(expr: Expression, dynamic?: string): string | undefined {
  if (expr.type === 'LogicalExpression' && expr.operator === '||') {
    const left = exportKey(expr.left, dynamic);
    return left && left === exportKey(expr.right, dynamic) ? left : undefined;
  }
  if (expr.type !== 'MemberExpression') return;
  const { object, property, computed } = expr;
  if (object.type !== 'ThisExpression' && !(object.type === 'Identifier' && roots.has(object.name))) return;
  if (!computed && property.type === 'Identifier') return JSON.stringify(property.name);
  if (computed && property.type === 'Literal' && typeof property.value === 'string') return JSON.stringify(property.value);
  if (computed && property.type === 'Identifier' && property.name === dynamic) return dynamic;
}

// 只解析库文本之后的 return。动态属性名必须来自 JSON.stringify(标识符)，
// 不求值模板，也不把原始模板或任意表达式交给编译器。
function readExport(template: TemplateLiteral) {
  if (template.quasis[0].value.cooked?.trim()) return;
  let tail = template.quasis[1].value.cooked ?? '';
  let key: string | undefined;
  for (const [i, expr] of template.expressions.slice(1).entries()) {
    if (expr.type !== 'CallExpression' || expr.arguments.length !== 1) return;
    const { callee, arguments: [arg] } = expr;
    if (callee.type !== 'MemberExpression' || callee.computed ||
        callee.object.type !== 'Identifier' || callee.object.name !== 'JSON' ||
        callee.property.type !== 'Identifier' || callee.property.name !== 'stringify' ||
        arg.type !== 'Identifier' || (key && key !== arg.name)) return;
    key = arg.name;
    tail += key + template.quasis[i + 2].value.cooked;
  }
  try {
    const statements = parse(tail, { ecmaVersion: 'latest', allowReturnOutsideFunction: true })
      .body.filter(s => s.type !== 'EmptyStatement');
    const [ret] = statements;
    if (statements.length === 1 && ret.type === 'ReturnStatement' && ret.argument) return exportKey(ret.argument, key);
  } catch { return; } // 其他构造器的模板解析失败不应使本模块的库加载器失效。
}

// 参数、局部声明或导入可以遮蔽内置 Function 和 JSON。此时保留插件自己的实现。
function shadowsBuiltin(scope: AnyNode[]) {
  const local = (id?: AnyNode | null) => id?.type === 'Identifier' && (id.name === 'Function' || id.name === 'JSON');
  return scope.some(parent => {
    switch (parent.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return local(parent.id) || parent.params.some(local);
      case 'Program':
      case 'BlockStatement':
        return parent.body.some(stmt => {
          if (stmt.type === 'ImportDeclaration') return stmt.specifiers.some(s => local(s.local));
          if (stmt.type === 'VariableDeclaration') return stmt.declarations.some(d => local(d.id));
          return (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') && local(stmt.id);
        });
      default: return false;
    }
  });
}

function readsLibrary(scope: AnyNode[], name: string, before: number) {
  for (let i = scope.length - 2; i >= 0; i--) {
    const parent = scope[i];
    if (parent.type !== 'BlockStatement' && parent.type !== 'Program') {
      if (parent.type === 'ArrowFunctionExpression' || parent.type === 'FunctionExpression' ||
          parent.type === 'FunctionDeclaration') return false;
      continue;
    }
    return parent.body.some(stmt => stmt.end <= before && stmt.type === 'VariableDeclaration' &&
      stmt.declarations.some(({ id, init }) => {
        if (id.type !== 'Identifier' || id.name !== name || init?.type !== 'AwaitExpression') return false;
        const call = init.argument;
        return call.type === 'CallExpression' && !call.arguments.length && call.callee.type === 'MemberExpression' &&
          !call.callee.computed && call.callee.property.type === 'Identifier' && call.callee.property.name === 'text';
      }));
  }
  return false;
}

export function collectUmdLoaderEdits(src: string) {
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  if (!src.includes('Function') || !src.includes('exports') || !src.includes('define')) return edits;
  try {
    const program = parse(src, { ecmaVersion: 'latest', sourceType: 'module' });
    ancestor(program, {
      NewExpression(node, _, scope) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'Function') return;
        const body = node.arguments.at(-1);
        if (body?.type !== 'TemplateLiteral' || body.expressions[0]?.type !== 'Identifier') return;
        const params = node.arguments.slice(0, -1).map(arg => arg.type === 'Literal' ? arg.value : null);
        if (!params.includes('define') || !params.includes('exports') ||
            !params.every(p => typeof p === 'string' && globals.has(p))) return;
        const name = body.expressions[0].name;
        if (!readsLibrary(scope as AnyNode[], name, node.start) || shadowsBuiltin(scope as AnyNode[])) return;
        const key = readExport(body);
        if (key) edits.push({
          start: node.start, end: node.end,
          replacement: '(await __TAVERN_GRAPH_REG__.importUmd(' + name + ', ' + key + ', ' + JSON.stringify(params) + '))',
        });
      },
    });
  } catch {
    // 未能解析的模块原样交给已有加载器，不降级到正则替换或动态执行。
    return [];
  }
  return edits;
}

type Factory = (this: unknown, ...args: unknown[]) => void;

export function createUmdImporter(
  modules: Record<string, string>,
  load: (path: string, factory: string) => Promise<Record<string, unknown>>,
  libraries?: ReadonlyMap<string, string>,
) {
  // 只加载安装快照或前端自带的原文件。收到的字符串只是查找键，任何追加、截断或替换都不会参与编译。
  return async (source: string, key: string, params: string[]) => {
    const path = Object.keys(modules).find(name => modules[name] === source);
    const bundled = !path && libraries ? [...libraries].find(([, code]) => code === source) : undefined;
    const code = path ? modules[path] : bundled?.[1];
    if (!code || !/\bdefine\s*\.\s*amd\b/.test(code) || !/\bexports\b/.test(code)) {
      throw new Error('仅支持当前扩展包或宿主内置的 UMD 库');
    }
    const ns = await load(path ?? 'bundled/' + encodeURIComponent(bundled![0]), [
      'export function install(' + [...globals].join(', ') + ') {',
      code,
      '}',
    ].join('\n'));
    const install = ns.install as Factory;
    return function (this: unknown, ...args: unknown[]) {
      const values = new Map(params.map((name, i) => [name, args[i]]));
      install.call(this, ...Array.from(globals, name => values.get(name)));
      for (const scope of [this, ...values.values()]) {
        if (scope && Object.hasOwn(scope, key)) return (scope as Record<string, unknown>)[key];
      }
    };
  };
}
