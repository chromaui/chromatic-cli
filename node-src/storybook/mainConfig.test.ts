import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { findMainConfig } from './mainConfig';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(path.join(os.tmpdir(), 'main-config-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const configFolder = (...files: string[]) => {
  const directory = path.join(folder, '.storybook');
  mkdirSync(directory);
  for (const file of files) writeFileSync(path.join(directory, file), '');
  return directory;
};

it.each([
  'main.js',
  'main.cjs',
  'main.mjs',
  'main.jsx',
  'main.cjsx',
  'main.mjsx',
  'main.ts',
  'main.cts',
  'main.mts',
  'main.tsx',
  'main.ctsx',
  'main.mtsx',
])('finds %s', (name) => {
  expect(findMainConfig(configFolder('preview.ts', name))).toBe(name);
});

it('finds no main config among other files', () => {
  expect(
    findMainConfig(configFolder('main.json', 'main.d.ts', 'preview.ts', 'main'))
  ).toBeUndefined();
});

it('skips a main config nothing can be read at only when asked', () => {
  const directory = configFolder('main.ts');
  symlinkSync(path.join(folder, 'missing.js'), path.join(directory, 'main.cjs'));

  expect(findMainConfig(directory)).toBe('main.cjs');
  expect(findMainConfig(directory, { skipMissing: true })).toBe('main.ts');
});

it('finds nothing where the path is a file or missing', () => {
  writeFileSync(path.join(folder, 'main.ts'), '');
  expect(findMainConfig(path.join(folder, 'main.ts'))).toBeUndefined();
  expect(findMainConfig(path.join(folder, 'missing'))).toBeUndefined();
});
