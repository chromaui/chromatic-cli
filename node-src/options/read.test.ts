import { describe, expect, it } from 'vitest';

import { readActionInputs } from '.';

describe('readActionInputs', () => {
  it('passes an unset multi-line input as an empty list and leaves other unset inputs out', () => {
    const flags = readActionInputs((_, multiline) => (multiline ? [] : ''));
    // The diagnostics file shows these flags, so an unset input reads as it always has.
    expect(flags).toEqual({ externals: [], untraced: [], onlyStoryFiles: [], onlyStoryNames: [] });
  });
});
