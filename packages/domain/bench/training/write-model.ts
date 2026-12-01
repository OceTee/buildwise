import { renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function writeModel(defaultPath: URL, model: unknown, output?: string) {
  const path = output ?? fileURLToPath(defaultPath);
  const temporary = path + '.' + process.pid + '.tmp';
  writeFileSync(temporary, JSON.stringify(model), { flag: 'wx' });
  renameSync(temporary, path);
}
