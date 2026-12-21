import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { isDirectory, isFile } from './pathKind';

let root: string;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'path-kind-'));
  writeFileSync(path.join(root, 'file.txt'), 'text');
  mkdirSync(path.join(root, 'folder'));
  symlinkSync(path.join(root, 'file.txt'), path.join(root, 'link-to-file'));
  symlinkSync(path.join(root, 'folder'), path.join(root, 'link-to-folder'));
  symlinkSync(path.join(root, 'missing'), path.join(root, 'dangling'));
  symlinkSync(path.join(root, 'loop'), path.join(root, 'loop'));
});

afterAll(() => {
  chmodSync(root, 0o700);
  rmSync(root, { recursive: true, force: true });
});

describe.each([
  ['a file', 'file.txt', { file: true, directory: false }],
  ['a folder', 'folder', { file: false, directory: true }],
  ['a symlink to a file', 'link-to-file', { file: true, directory: false }],
  ['a symlink to a folder', 'link-to-folder', { file: false, directory: true }],
  ['a missing path', 'missing', { file: false, directory: false }],
  ['a path under a file', 'file.txt/inside', { file: false, directory: false }],
  ['a dangling symlink', 'dangling', { file: false, directory: false }],
  ['a symlink loop', 'loop', { file: false, directory: false }],
  ['a name past the length limit', 'x'.repeat(300), { file: false, directory: false }],
  ['a name with a null byte', '\0virtual:module', { file: false, directory: false }],
])('%s', (_, name, expected) => {
  it(`isFile is ${expected.file} and isDirectory is ${expected.directory}`, () => {
    const at = path.join(root, name);
    expect({ file: isFile(at), directory: isDirectory(at) }).toEqual(expected);
  });
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'answers false, without throwing, behind a folder it cannot search',
  () => {
    const locked = path.join(root, 'locked');
    mkdirSync(locked);
    writeFileSync(path.join(locked, 'file.txt'), 'text');
    chmodSync(locked, 0o000);
    try {
      const at = path.join(locked, 'file.txt');
      expect({ file: isFile(at), directory: isDirectory(at) }).toEqual({
        file: false,
        directory: false,
      });
    } finally {
      chmodSync(locked, 0o700);
    }
  }
);
