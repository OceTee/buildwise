// Code size by kind (characters excluding whitespace): comments, string literals, type declarations, logic.
// Usage: node scripts/code-size.cjs packages/domain/src apps/api/src
const ts = require('typescript');
const fs = require('fs'), path = require('path');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) && !/generated/.test(e.name) ? [path.join(d, e.name)] : []);
for (const dir of process.argv.slice(2)) {
  const t = { total: 0, comments: 0, strings: 0, types: 0, data: 0 }; const per = [];
  for (const f of walk(dir)) {
    const src = fs.readFileSync(f, 'utf8'); const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true);
    const nonws = (s) => s.replace(/\s+/g, '').length; const tot = nonws(src); t.total += tot;
    let c = 0; ts.forEachChild(sf, function v(n) { for (const r of ts.getLeadingCommentRanges(src, n.pos) ?? []) c += nonws(src.slice(r.pos, r.end)); ts.forEachChild(n, v); });
    let s = 0, ty = 0;
    (function v(n) {
      if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) { s += nonws(n.getText(sf)); return; }
      if (ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) { ty += nonws(n.getText(sf)); return; }
      ts.forEachChild(n, v);
    })(sf);
    t.comments += c; t.strings += s; t.types += ty;
    per.push([path.relative(dir, f), tot, tot - c - s - ty]);
  }
  const pct = (x) => (100 * x / t.total).toFixed(0) + '%';
  console.log(dir, 'total', t.total, '| comments', pct(t.comments), '| strings', pct(t.strings), '| types', pct(t.types), '| logic', pct(t.total - t.comments - t.strings - t.types));
  per.sort((a, b) => b[2] - a[2]); console.log('  most logic:', per.slice(0, 12).map(([f, , l]) => `${f} ${Math.round(l / 1000)}k`).join(', '));
}
