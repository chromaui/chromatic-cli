import { expect, it } from 'vitest';

import EndReleaseNotesAtCommentPlugin from './endReleaseNotesAtComment.cjs';

type ParseCommit = (commit: any) => any;

// Runs the plugin's `parseCommit` tap the way `auto` does, after `auto` has added the PR body.
function parseBody(body: string) {
  const taps: ParseCommit[] = [];
  const logParse = {
    hooks: { parseCommit: { tap: (_name: string, tap: ParseCommit) => taps.push(tap) } },
  };
  new EndReleaseNotesAtCommentPlugin().apply({
    hooks: { onCreateLogParse: { tap: (_name: string, tap: (lp: any) => void) => tap(logParse) } },
  });
  expect(taps).toHaveLength(1);
  return taps[0]({ pullRequest: { number: 1, body } }).pullRequest.body;
}

it('ends Release Notes at the first HTML comment after the heading', () => {
  const body = [
    '## Why',
    '',
    '<!-- a comment before the notes stays -->',
    '',
    '## Release Notes',
    '',
    '**Builds no longer fail.** Details.',
    '',
    '<!-- This is an auto-generated comment: release notes by some-review-bot -->',
    '### Summary by the bot',
    '- bot line',
    '<!-- end of auto-generated comment -->',
  ].join('\r\n');

  expect(parseBody(body)).toBe(
    [
      '## Why',
      '',
      '<!-- a comment before the notes stays -->',
      '',
      '## Release Notes',
      '',
      '**Builds no longer fail.** Details.',
      '',
    ].join('\r\n') + '\r'
  );
});

it('leaves a body without Release Notes unchanged', () => {
  const body = '## Why\n\nText.\n\n<!-- GITHUB_RELEASE PR BODY: canary-version -->\n';
  expect(parseBody(body)).toBe(body);
});
