import { describe, expect, it } from 'vitest';

import { branchOption, decideBranchOptions, keepBranchDecisions } from './branchDecisions';

describe('branchOption', () => {
  it("reads the run's own decisions, and throws for a run gitInfo hasn't decided", () => {
    const decided = {};
    const second = {};
    const other = {};
    keepBranchDecisions(decided, decideBranchOptions({ skip: 'main' }, 'main'));
    keepBranchDecisions(second, decideBranchOptions({ skip: 'main' }, 'release'));

    expect(branchOption(decided, 'skip')).toBe(true);
    expect(branchOption(decided, 'forceRebuild')).toBe(false);
    expect(branchOption(second, 'skip')).toBe(false);
    // Replacing one run's decisions leaves the other's alone.
    keepBranchDecisions(second, decideBranchOptions({ skip: 'release' }, 'release'));
    keepBranchDecisions(decided, decideBranchOptions({}, 'main'));
    expect(branchOption(second, 'skip')).toBe(true);
    expect(branchOption(decided, 'skip')).toBe(false);
    expect(() => branchOption(other, 'skip')).toThrow(
      "branchOption(ctx, 'skip') was read before gitInfo decided the branch options."
    );
  });
});
