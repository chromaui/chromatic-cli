import { cpSync, mkdtempSync, readdirSync, renameSync } from 'node:fs';
import { Module } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mocksDirectory = fileURLToPath(new URL('../__mocks__/', import.meta.url));

/**
 * Copy a project from `node-src/__mocks__` to a temporary directory, restoring the real names of
 * its manifests and lockfiles (`package.mock.json` becomes `package.json`, `yarn.mock.lock` becomes
 * `yarn.lock`). The mocks are stored under the `.mock` names so Dependabot doesn't treat them as
 * projects and open security updates against them.
 *
 * @param mockPath Path of the project relative to `node-src/__mocks__`, such as `dependencyChanges/plain`
 *
 * @returns The path of the copy.
 */
export function copyMockProject(mockPath: string) {
  const target = mkdtempSync(path.join(os.tmpdir(), 'chromatic-mock-'));
  cpSync(path.join(mocksDirectory, mockPath), target, { recursive: true });
  for (const file of readdirSync(target, { recursive: true, encoding: 'utf8' })) {
    const realName = file.replace(/\.mock(\.[^./]+)$/, '$1');
    if (realName !== file) renameSync(path.join(target, file), path.join(target, realName));
  }
  return target;
}

/**
 * Utility to "mock" `require.resolve` in tests.
 *
 * This is quite hacky solution to work-around mocking `require.resolve` but
 * it works. Internally `require.resolve` calls `Module._resolveFilename` so we
 * can intercept it.
 *
 * @param from Input of `require.resolve(<from>)`
 * @param to Output of the mocked call, as in `const to = require.resolve(<from>)`
 * @param error Optional error to throw instead of returning `to`
 *
 * @returns `function restore()` that restores mock back to original implementation
 */
export function patchModulePath(from: string, to: string, error?: Error) {
  // @ts-expect-error -- untyped
  const original = Module._resolveFilename;

  // @ts-expect-error -- untyped
  Module._resolveFilename = (request: string, parent: NodeModule) => {
    if (request === from) {
      if (error) {
        throw error;
      }

      return to;
    }

    return original(request, parent);
  };

  return function restore() {
    // @ts-expect-error -- untyped
    Module._resolveFilename = original;
  };
}
