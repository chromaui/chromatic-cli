// What a lint directive comment may do. eslint.config.mjs loads the comments plugin these rules come
// from (comments.recommended), and applies them to every file it lints.

// The size rules that source files can't disable, so a long file or function gets split instead.
// Test files may still disable them (see the test exceptions in eslint.config.mjs). Past mistake:
// doctor and init shipped 5 disables of complexity and max-statements whose reason was "prototype;
// split into smaller steps if this ships".
export const sizeRules = ['max-lines', 'complexity', 'max-statements'];

export const lintDirectiveChecks = [
  {
    rules: {
      // Every disable says after `--` why the code can't meet the rule. Past mistake: disables whose
      // only explanation was a "TODO: refactor this function" comment above them.
      '@eslint-community/eslint-comments/require-description': 'error',
      // Comments may disable and enable rules, but not configure them. Past mistake: gitInfo.ts
      // raised its own line cap with `/* eslint max-lines: ["error", 575] */`.
      '@eslint-community/eslint-comments/no-use': [
        'error',
        {
          allow: [
            'eslint-disable',
            'eslint-disable-line',
            'eslint-disable-next-line',
            'eslint-enable',
          ],
        },
      ],
    },
  },
];
