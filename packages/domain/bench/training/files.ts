import { readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const root = fileURLToPath(new URL('../../../../', import.meta.url));
export const stateDir = join(root, 'training-state');
export function atomicJson(path: string, value: unknown) {
  const tmp = path + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  renameSync(tmp, path);
}
export function caseFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const path = join(dir, e.name);
    return e.isDirectory() ? caseFiles(path) : e.name.endsWith('.jsonl') ? [path] : [];
  }).sort();
}
export function readRows<T>(path: string): T[] {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((s, i) => {
    try { return JSON.parse(s) as T; } catch { throw Error('Invalid JSON at ' + path + ' line ' + (i + 1)); }
  });
}
export function normalize(text: string) {
  return text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
