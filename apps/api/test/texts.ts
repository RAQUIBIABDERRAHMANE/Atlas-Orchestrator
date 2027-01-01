import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const PLACES = ['apps/api/src', 'apps/web/app', 'apps/web/components', 'apps/web/lib', 'packages/shared/src'];

/** Every text the code shows, as tr() and later() write it, with the first place that uses it. */
export function texts() {
  const found = new Map<string, string>();
  const wrong: string[] = [];
  for (const place of PLACES) {
    for (const file of readdirSync(path.join(ROOT, place), { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file) || /(^|[\\/])(i18n|english(-\w+)?)\.ts$/.test(file)) continue;
      const name = `${place}/${file.replaceAll('\\', '/')}`;
      const source = ts.createSourceFile(name, readFileSync(path.join(ROOT, name), 'utf8'), ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const add = (key: string, node: ts.Node) => found.has(key) || found.set(key, `${name}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
      const look = (node: ts.Node) => {
        if (ts.isTaggedTemplateExpression(node) && node.tag.getText(source) === 'tr') {
          const t = node.template;
          add(ts.isNoSubstitutionTemplateLiteral(t) ? t.text : t.head.text + t.templateSpans.map((s, i) => `{${i}}${s.literal.text}`).join(''), node);
        } else if (ts.isCallExpression(node) && ['tr', 'later', 'inAnyLanguage'].includes(node.expression.getText(source)) && node.arguments[0]) {
          const text = node.arguments[0];
          if (ts.isStringLiteralLike(text)) add(text.text, node);
          else if (ts.isTemplateExpression(text) || node.expression.getText(source) === 'later') wrong.push(`${name}: ${node.getText(source).slice(0, 80)}`);
        }
        ts.forEachChild(node, look);
      };
      look(source);
    }
  }
  return { found, wrong };
}
