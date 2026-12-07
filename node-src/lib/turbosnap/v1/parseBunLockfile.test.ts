import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';

import { copyMockProject } from '../../testUtilities';
import { LockFileParseFailedError } from './errors';
import {
  parseBunLockfile,
  parseBunLockJson,
  resolvedIdentityFromBunEntry,
  stripJsonc,
} from './parseBunLockfile';

const writeLockfileProject = (lockfile: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chromatic-bun-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "demo", "version": "1.0.0" }\n');
  fs.writeFileSync(path.join(dir, 'bun.lock'), lockfile);
  return dir;
};

describe('stripJsonc', () => {
  it('strips trailing commas and comments', () => {
    const input = `{
      // line comment
      "lockfileVersion": 1, /* block */
      "packages": {
        "lodash": ["lodash@4.17.21", "", {}, "sha512-abc"],
      },
    }`;
    expect(JSON.parse(stripJsonc(input))).toEqual({
      lockfileVersion: 1,
      packages: {
        lodash: ['lodash@4.17.21', '', {}, 'sha512-abc'],
      },
    });
  });

  it('strips a trailing comma separated from the delimiter by a comment', () => {
    const input = `{
      "lockfileVersion": 1,
      "packages": {
        "lodash": ["lodash@4.17.21", "", {}, "sha512-abc"], // trailing entry
      },
    }`;
    expect(JSON.parse(stripJsonc(input))).toEqual({
      lockfileVersion: 1,
      packages: {
        lodash: ['lodash@4.17.21', '', {}, 'sha512-abc'],
      },
    });

    const blockInput = `{ "a": [1, 2, /* last */ ], }`;
    expect(JSON.parse(stripJsonc(blockInput))).toEqual({ a: [1, 2] });
  });

  it('does not strip commas or slashes inside strings', () => {
    const input = `{ "url": "https://example.com/a,b//c", }`;
    expect(JSON.parse(stripJsonc(input))).toEqual({
      url: 'https://example.com/a,b//c',
    });
  });
});

describe('resolvedIdentityFromBunEntry', () => {
  it('parses scoped and unscoped identities from element 0', () => {
    expect(resolvedIdentityFromBunEntry('lodash', ['lodash@4.17.21', '', {}, 'x'])).toEqual({
      name: 'lodash',
      version: '4.17.21',
    });
    expect(
      resolvedIdentityFromBunEntry('@babel/core', ['@babel/core@7.7.5', '', {}, 'x'])
    ).toEqual({
      name: '@babel/core',
      version: '7.7.5',
    });
  });

  it('includes the resolved revision from the .bun-tag of a github entry', () => {
    expect(
      resolvedIdentityFromBunEntry('@tanstack/react-store', [
        '@tanstack/react-store@github:TanStack/store',
        {},
        'TanStack-store-24a971c',
      ])
    ).toEqual({
      name: '@tanstack/react-store',
      version: 'github:TanStack/store#24a971c',
    });
  });

  it('includes the resolved revision from the .bun-tag of a git entry', () => {
    const sha = '1234567890abcdef1234567890abcdef12345678';
    expect(
      resolvedIdentityFromBunEntry('pkg', ['pkg@git+ssh://github.com/u/r.git', {}, sha])
    ).toEqual({
      name: 'pkg',
      version: `git+ssh://github.com/u/r.git#${sha}`,
    });
  });

  it('keeps the revision a newer lockfile appends to the spec', () => {
    expect(
      resolvedIdentityFromBunEntry('is-number', [
        'is-number@github:jonschlinkert/is-number#98e8ff1',
        {},
        'jonschlinkert-is-number-98e8ff1',
        'sha512-abc',
      ])
    ).toEqual({
      name: 'is-number',
      version: 'github:jonschlinkert/is-number#98e8ff1',
    });
  });

  it('fails closed when a git entry has no resolved revision', () => {
    expect(
      resolvedIdentityFromBunEntry('pkg', ['pkg@github:u/r', {}, 'sha512-abc'])
    ).toBeUndefined();
  });
});

describe('parseBunLockJson', () => {
  it('parses lockfileVersion and packages', () => {
    expect(parseBunLockJson('{ "lockfileVersion": 1, "packages": {} }')).toEqual({
      lockfileVersion: 1,
      packages: {},
    });
  });
});

describe('parseBunLockfile', () => {
  it('builds a dep graph from the fixture bun.lock', () => {
    const project = copyMockProject('dependencyParsing');
    const graph = parseBunLockfile(
      path.join(project, 'package.json'),
      path.join(project, 'bun.lock')
    );
    const names = graph.getDepPkgs().map((pkg) => pkg.name);
    expect(names).toEqual(
      expect.arrayContaining(['react', 'react-dom', 'moment', '@babel/core', 'chromatic'])
    );
  });

  it('fails closed on unsupported lockfileVersion', () => {
    const dir = writeLockfileProject('{ "lockfileVersion": 99, "packages": {} }\n');
    expect(() =>
      parseBunLockfile(path.join(dir, 'package.json'), path.join(dir, 'bun.lock'))
    ).toThrow(LockFileParseFailedError);
  });

  it('fails closed when the packages map is missing or malformed', () => {
    for (const lockfile of [
      '{ "lockfileVersion": 1 }\n',
      '{ "lockfileVersion": 1, "packages": null }\n',
      '{ "lockfileVersion": 1, "packages": [] }\n',
      '{ "lockfileVersion": 1, "packages": "lodash" }\n',
    ]) {
      const dir = writeLockfileProject(lockfile);
      expect(() =>
        parseBunLockfile(path.join(dir, 'package.json'), path.join(dir, 'bun.lock'))
      ).toThrow(LockFileParseFailedError);
    }
  });

  it('fails closed on an unresolvable package entry', () => {
    const dir = writeLockfileProject('{ "lockfileVersion": 1, "packages": { "weird": [123] } }\n');
    expect(() =>
      parseBunLockfile(path.join(dir, 'package.json'), path.join(dir, 'bun.lock'))
    ).toThrow(LockFileParseFailedError);
  });

  it('gives a git dependency a new identity when its resolved revision moves', () => {
    const lockfileWithTag = (tag: string) =>
      `{
        "lockfileVersion": 1,
        "packages": {
          "pkg": ["pkg@github:u/r", {}, "${tag}"],
        },
      }\n`;
    const before = writeLockfileProject(lockfileWithTag('u-r-aaaaaaa'));
    const after = writeLockfileProject(lockfileWithTag('u-r-bbbbbbb'));

    const versionIn = (dir: string) =>
      parseBunLockfile(path.join(dir, 'package.json'), path.join(dir, 'bun.lock'))
        .getDepPkgs()
        .find((pkg) => pkg.name === 'pkg')?.version;

    expect(versionIn(before)).toBe('github:u/r#aaaaaaa');
    expect(versionIn(after)).toBe('github:u/r#bbbbbbb');
  });

  it('wraps parse failures in LockFileParseFailedError', () => {
    const project = copyMockProject('dependencyParsing');
    expect(() =>
      parseBunLockfile(path.join(project, 'package.json'), path.join(project, 'package.json'))
    ).toThrow(LockFileParseFailedError);
  });
});
