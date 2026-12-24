import path from 'node:path';

import comments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const eslint = new ESLint({ cwd: root });
const linter = new Linter({ configType: 'flat' });

// Runs the comment rules that eslint.config.mjs sets for the file on code, so a later block that
// turns one off for that file fails here too. The other rules need type information, and these
// rules read only comments.
const commentRulesHit = async (code, filename) => {
  const { rules } = await eslint.calculateConfigForFile(path.join(root, filename));
  const config = [
    {
      files: ['**/*.{js,cjs,mjs,ts}'],
      languageOptions: { parser: tseslint.parser },
      // The snippets disable rules that don't run here.
      linterOptions: { reportUnusedDisableDirectives: 'off' },
    },
    { plugins: comments.recommended.plugins },
    {
      rules: Object.fromEntries(
        Object.entries(rules).filter(([name]) => name.startsWith('@eslint-community/'))
      ),
    },
  ];
  return linter
    .verify(code, config, { filename: path.join(root, filename) })
    .filter((problem) => problem.ruleId && problem.severity === 2)
    .map((problem) => problem.ruleId.replace('@eslint-community/eslint-comments/', ''));
};

const sizeRules = ['max-lines', 'complexity', 'max-statements'];
// One existing file of each kind ESLint lints here.
const sourceFiles = [
  'action-src/main.ts',
  'bin-src/doctor.ts',
  'bin-src/register.js',
  'bin-src/setup/init.ts',
  'node-src/lib/log.ts',
  'isChromatic.js',
  'scripts/publishAction.mjs',
  'scripts/endReleaseNotesAtComment.cjs',
  'eslint/failureModule.mjs',
];
const testFiles = [
  'bin-src/doctor.test.ts',
  'node-src/lib/turbosnap/v2/manifest.test.ts',
  'eslint/failureModule.test.mjs',
];
const lintedFiles = [...sourceFiles, ...testFiles];
const cross = (as, bs) => as.flatMap((a) => bs.map((b) => [a, b]));

describe('source files split long functions instead of disabling the size rules', () => {
  // aa60811d shipped these in doctor and init.
  it.each([
    ['bin-src/doctor.ts', 'complexity, max-statements'],
    ['bin-src/setup/init.ts', 'complexity, max-statements'],
    ['bin-src/setup/detect.ts', 'complexity'],
  ])("flags the prototype's disable in %s", async (filename, disabled) => {
    const code = `// eslint-disable-next-line ${disabled} -- prototype; split into smaller steps if this ships\nexport function main() {}\n`;
    expect(await commentRulesHit(code, filename)).toEqual(
      disabled.split(', ').map(() => 'no-restricted-disable')
    );
  });

  it.each(cross(sizeRules, sourceFiles))('flags disabling %s in %s', async (rule, filename) => {
    const code = `// eslint-disable-next-line ${rule} -- one branch per case\nexport function main() {}\n`;
    expect(await commentRulesHit(code, filename)).toEqual(['no-restricted-disable']);
  });

  it.each(cross(sizeRules, testFiles))(
    'lets a test file disable %s, in %s',
    async (rule, filename) => {
      const code = `// eslint-disable-next-line ${rule} -- one case per supported package manager\nexport function main() {}\n`;
      expect(await commentRulesHit(code, filename)).toEqual([]);
    }
  );
});

describe('every disable says why', () => {
  // 8b4c6279 added these in bin-src/init.ts and node-src/git/getCommitAndBranch.ts, with the TODO
  // as their only explanation.
  it.each(lintedFiles)(
    'flags a disable whose only explanation is a TODO above it, in %s',
    async (filename) => {
      const code =
        '// TODO: refactor this function\n// eslint-disable-next-line no-console\nconsole.log(1);\n';
      expect(await commentRulesHit(code, filename)).toEqual(['require-description']);
    }
  );

  it.each([
    '/* eslint-disable no-console */\n',
    'console.log(1); // eslint-disable-line no-console\n',
    '/* eslint-disable no-console -- logs on purpose */\n/* eslint-enable no-console */\n',
  ])('flags %j', async (code) => {
    expect(await commentRulesHit(code, 'node-src/lib/log.ts')).toEqual(['require-description']);
  });
});

describe('comments disable rules but never configure them', () => {
  // 8b0cf399 deleted this from the top of gitInfo.ts, which had raised its own line cap.
  it.each(lintedFiles)(
    'flags the line cap gitInfo.ts raised for itself, in %s',
    async (filename) => {
      const code = '/* eslint max-lines: ["error", 575] */\nexport const a = 1;\n';
      expect(await commentRulesHit(code, filename)).toContain('no-use');
    }
  );

  it.each([
    '/* eslint-env node */\n',
    '/* global window */\n',
    '/* globals window */\n',
    '/* exported main */\n',
  ])('flags %j', async (code) => {
    expect(await commentRulesHit(code, 'node-src/tasks/gitInfo.ts')).toContain('no-use');
  });

  it.each(['node-src/tasks/gitInfo.ts', 'scripts/publishAction.mjs'])(
    'allows each disable and enable directive with its reason, in %s',
    async (filename) => {
      const code = [
        '/* eslint-disable no-console -- prints the report users asked for */',
        'console.log(1); // eslint-disable-line no-alert -- the snippet asks nothing',
        '// eslint-disable-next-line no-alert -- the snippet asks nothing',
        'console.log(2);',
        '/* eslint-enable no-console -- only the report prints */',
        '',
      ].join('\n');
      expect(await commentRulesHit(code, filename)).toEqual([]);
    }
  );
});
