import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const src = path.resolve(__dirname, '../src');

// 只读语法树，避免触发 AGY 钩子或把沙箱字符串里的示例 import 误当作项目依赖。
// 分层检查覆盖类型与延迟加载。循环检查只沿会在模块初始化时执行的静态依赖走。
function importsOf(file: string) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const imports: { specifier: string; eager: boolean }[] = [];
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const target = node.moduleSpecifier;
      if (!target || !ts.isStringLiteral(target)) return;
      const clause = ts.isImportDeclaration(node) ? node.importClause : node;
      const names = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      const onlyTypes = clause?.isTypeOnly || (names && 'elements' in names && names.elements.length > 0 &&
        names.elements.every(item => item.isTypeOnly) && !(ts.isImportDeclaration(node) && node.importClause?.name));
      imports.push({ specifier: target.text, eager: !onlyTypes });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const target = node.arguments[0];
      if (target && ts.isStringLiteralLike(target)) imports.push({ specifier: target.text, eager: false });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      imports.push({ specifier: node.argument.literal.text, eager: false });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return imports;
}

const layers: string[] = [];
const graph = new Map<string, string[]>();
for (const file of ts.sys.readDirectory(src, ['.ts', '.tsx'])) {
  const name = path.relative(src, file).replaceAll('\\', '/').replace(/\.tsx?$/, '');
  const layer = name.split('/')[0];
  const eager: string[] = [];
  graph.set(name, eager);
  for (const { specifier, eager: staticImport } of importsOf(file)) {
    const relative = specifier.startsWith('.');
    const target = relative
      ? path.posix.join(path.posix.dirname(name), specifier).replace(/\.js$/, '')
      : specifier;
    if (relative && staticImport) eager.push(target);

    const edge = `src/${name} → ${specifier}`;
    const dependency = target.split('/')[0];
    if (layer === 'core' && ['agy', 'ui', 'react', 'react-dom', '@modelcontextprotocol'].includes(dependency)) {
      layers.push(`${edge}  核心层需要的宿主数据由调用方传入，共享类型放在对应核心模块。`);
    }
    if ((layer === 'ui' && dependency === 'agy') || (layer === 'agy' && dependency === 'ui')) {
      layers.push(`${edge}  侧栏调用走 callAppTool / registerAppAction，共用规则放在 core。`);
    }
    if (target === 'agy/mcp-server' || (target === 'ui/App' && name !== 'ui/main')) {
      layers.push(`${edge}  功能模块不要反向引用应用入口。类型见 app-model 或 mcp/context，实例服务由入口传入。`);
    }
  }
}

it('keeps core host-independent and application entry points out of feature modules', () => {
  expect(layers).toEqual([]);
});

it('loads the source modules without static import cycles', () => {
  const done = new Set<string>();
  const visiting = new Set<string>();
  function walk(name: string) {
    if (done.has(name)) return;
    if (visiting.has(name)) {
      const stack = [...visiting];
      throw new Error(`静态依赖成环，检查共享职责或改用类型导入。\n${[...stack.slice(stack.indexOf(name)), name].join(' → ')}`);
    }
    visiting.add(name);
    for (const target of graph.get(name) ?? []) walk(target);
    visiting.delete(name);
    done.add(name);
  }
  for (const name of graph.keys()) walk(name);
});
