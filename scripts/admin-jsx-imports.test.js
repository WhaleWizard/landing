import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';

// Resolve component names in their actual lexical scope. A lightweight, no-emit
// program only needs the selected TSX inputs: typecheck:app checks exports/types.
const ROOTS = ['src/app/components', 'src/app/pages'];
function collectFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? collectFiles(path) : entry.isFile() && entry.name.endsWith('.tsx') ? [path] : [];
  });
}

function missingBindings(files, virtualSources = {}) {
  const options = { jsx: ts.JsxEmit.Preserve, noResolve: true, noLib: true, types: [], noEmit: true };
  const host = ts.createCompilerHost(options);
  const getSource = host.getSourceFile.bind(host);
  host.getSourceFile = (file, ...args) => {
    const source = virtualSources[resolve(file)];
    return source === undefined ? getSource(file, ...args) : ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  };
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();
  const failures = [];
  for (const file of files) {
    const sf = program.getSourceFile(file);
    assert.ok(sf, 'Unreadable TSX: ' + file);
    function visit(node) {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        let root = node.tagName;
        while (ts.isPropertyAccessExpression(root)) root = root.expression;
        // Lowercase intrinsic names (div, svg, custom elements) are not variables.
        if (ts.isIdentifier(root) && (root !== node.tagName || /^[A-Z_$]/.test(root.text))) {
          const symbol = checker.resolveName(root.text, root, ts.SymbolFlags.Value, true);
          const typeOnly = symbol?.declarations?.some((d) => ts.isTypeOnlyImportOrExportDeclaration(d));
          if (!symbol || typeOnly) failures.push({ file, line: 1 + sf.getLineAndCharacterOfPosition(root.getStart(sf)).line, name: root.text });
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sf);
  }
  return failures;
}

test('every component used in page and recursively nested shared/admin markup has a value in scope', () => {
  const files = ROOTS.flatMap(collectFiles);
  assert.ok(files.some((file) => /[\\/]admin[\\/].+[\\/].+\.tsx$/i.test(file)), 'No nested admin TSX checked');
  const failures = missingBindings(files);
  assert.deepEqual(failures, [], failures.map((x) => x.file + ':' + x.line + ' <' + x.name + '>').join('\n'));
});

test('JSX scope regression: imported aliases, members, typed props, shadowed names and generics', () => {
  const file = resolve('fixture-jsx-scope.tsx');
  const source = [
    "import { Check as Tick } from 'demo'; import * as set from 'icons'; import type { Badge } from 'types';",
    'interface Phantom {}',
    'function row({icon: Icon}) { const Local = Icon; return <><Tick/><Icon/><Local/><set.Check/><div/></>; }',
    'function other() { return <><Missing/><Local/><Badge/><Phantom/></>; }',
    "const generic = factory<NotAComponent>(); const text = '<NotJsx>';",
  ].join('\n');
  assert.deepEqual(missingBindings([file], { [file]: source }).map(({ name }) => name), ['Missing', 'Local', 'Badge', 'Phantom']);
});
