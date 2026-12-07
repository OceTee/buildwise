// Enforces the dependency rules between packages and API modules (spec §7.2).
//  - packages/domain is pure: no framework, database, filesystem or app imports.
//  - apps/web talks to the API over HTTP only; it may import @bw/domain but never apps/api source.
//  - API platform/http/db layers never import feature modules.
//  - packages/domain has no import cycles: a bundler may load a cycle in a different order than Node does, and a
//    module-level value read before its module finished loading breaks the page (it once took down /build).
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url)); // decodes %20 and Windows drive letters
const files = (dir) => {
  try { statSync(dir); } catch { return []; }
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name);
    if (d.isDirectory()) return ['node_modules', '.next', 'dist'].includes(d.name) ? [] : files(p);
    return /\.(ts|tsx|mts)$/.test(d.name) ? [p] : [];
  });
};
const imports = (f) => [...readFileSync(f, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]);

const rules = [
  { dir: 'packages/domain/src', deny: [/^fastify/, /^pg$/, /^@electric-sql/, /^node:fs/, /^next/, /^react/, /apps\//, /^sharp$/], why: 'domain must stay pure' },
  { dir: 'apps/web', deny: [/apps\/api/, /^@bw\/api/, /^pg$/, /^@electric-sql/, /^fastify/], why: 'the web app reaches the API over HTTP only' },
  { dir: 'apps/api/src/platform', deny: [/\/modules\//], why: 'platform must not depend on feature modules' },
  { dir: 'apps/api/src/http', deny: [/\/modules\//], why: 'http layer must not depend on feature modules' },
  { dir: 'apps/api/src/db', deny: [/\/modules\//, /\/http\//], why: 'db layer must not depend on modules or http' },
];

const violations = [];
for (const r of rules) {
  const found = files(join(root, r.dir));
  // A rule that sees no files would pass silently (it once did, on a path with a space in it).
  if (!found.length) violations.push(`${r.dir}: no source files found; the check cannot run`);
  for (const f of found) {
    for (const spec of imports(f)) if (r.deny.some((d) => d.test(spec))) violations.push(`${relative(root, f).split(sep).join('/')}: imports "${spec}" (${r.why})`);
  }
}
// Import cycles in the domain package (type-only imports do not load anything, so they cannot cause one).
{
  const dir = join(root, 'packages/domain/src'); const all = files(dir); const known = new Set(all);
  const valueImports = (f) => [...readFileSync(f, 'utf8').matchAll(/^(?:import|export)\s+(type\s+)?([^;]*?)from\s+['"](\.[^'"]+)['"]/gms)]
    .filter((m) => !m[1] && !/^\{[^}]*\}\s*$/.test(m[2].trim()) || (!m[1] && m[2].trim().startsWith('{') && m[2].replace(/[{}\s]/g, '').split(',').some((x) => x && !x.startsWith('type'))))
    .map((m) => { const b = join(dirname(f), m[3].replace(/\.js$/, '')); return [`${b}.ts`, join(b, 'index.ts')].find((c) => known.has(c)); }).filter(Boolean);
  const graph = new Map(all.map((f) => [f, valueImports(f)]));
  const state = new Map(); const stack = [];
  const visit = (f) => {
    state.set(f, 1); stack.push(f);
    for (const g of graph.get(f) ?? []) {
      if (state.get(g) === 1) { violations.push(`import cycle: ${[...stack.slice(stack.indexOf(g)), g].map((x) => relative(dir, x).split(sep).join('/')).join(' -> ')}`); continue; }
      if (!state.has(g)) visit(g);
    }
    stack.pop(); state.set(f, 2);
  };
  for (const f of all) if (!state.has(f)) visit(f);
}
if (violations.length) { console.error(`Module boundary violations:\n  ${violations.join('\n  ')}`); process.exit(1); }
console.log('Module boundaries OK');
