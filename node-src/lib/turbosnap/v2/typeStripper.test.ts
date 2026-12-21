import { mkdirSync, symlinkSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

import TestLogger from '../../testLogger';
import { temporaryDirectory, write } from './__fixtures__/temporaryDisk';
import { loadTypeStripper, TypeStripper } from './typeStripper';

// The CLI's own install has esbuild as a dev dependency, which stands in for a project's here.
const cliRoot = process.cwd();
const log = new TestLogger();

function cliStripper(): TypeStripper {
  const stripper = loadTypeStripper(log, [cliRoot]);
  if (!stripper) throw new Error(`No esbuild resolves from ${cliRoot}`);
  return stripper;
}

describe('loadTypeStripper', () => {
  it('loads the esbuild a directory resolves, with its version', () => {
    expect(cliStripper().version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('resolves esbuild through Storybook when the project has none of its own', () => {
    // A strict package manager installs esbuild beside Storybook, where only Storybook resolves it.
    const root = temporaryDirectory();
    write(
      root,
      'node_modules/storybook/package.json',
      JSON.stringify({ name: 'storybook', version: '10.0.0' })
    );
    mkdirSync(path.join(root, 'node_modules/storybook/node_modules'));
    symlinkSync(
      path.join(cliRoot, 'node_modules/esbuild'),
      path.join(root, 'node_modules/storybook/node_modules/esbuild'),
      'dir'
    );

    expect(loadTypeStripper(log, [root])?.version).toBe(cliStripper().version);
  });

  it('is undefined when no directory resolves esbuild', () => {
    expect(loadTypeStripper(log, [temporaryDirectory()])).toBeUndefined();
  });
});

function strip(code: string, file = '/project/src/file.ts') {
  return cliStripper().strip(code, file);
}

describe('TypeStripper strip', () => {
  it('leaves the same code when only types change', async () => {
    expect(
      await strip(
        `export interface Props { label: string }\nexport const f = (p: Props): string => p.label;`
      )
    ).toBe(
      await strip(
        `export interface Props { label: string; tone?: 'loud' }\nexport const f = (p: Props) => p.label;`
      )
    );
  });

  it('leaves the same code when only comments or formatting change', async () => {
    expect(await strip(`/** The label. */\nexport const label = 'Hi';`)).toBe(
      await strip(`// Shown on the button.\nexport const label =\n  'Hi'`)
    );
  });

  it('changes the code when what runs changes', async () => {
    expect(await strip(`export const label = 'Hi';`)).not.toBe(
      await strip(`export const label = 'Hello';`)
    );
  });

  it('keeps JSX in a .tsx file as JSX', async () => {
    expect(
      await strip(`export const A = (p: { x: string }) => <div>{p.x}</div>;`, '/project/src/A.tsx')
    ).toContain('<div>');
  });

  it('keeps a class field that only declares a type, which is a runtime property', async () => {
    expect(await strip(`class A { x: string; }`)).not.toBe(
      await strip(`class A { declare x: string; }`)
    );
  });

  it('lowers a decorator through a __decorate helper', async () => {
    expect(await strip(`declare const sealed: any;\n@sealed export class A {}`)).toContain(
      '__decorate'
    );
  });

  it('rejects code that does not parse', async () => {
    await expect(strip(`export const = ;`)).rejects.toThrow();
  });
});
