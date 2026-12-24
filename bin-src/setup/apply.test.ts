import * as clack from '@clack/prompts';
import { describe, expect, it, vi } from 'vitest';

import { pendingIds } from './apply';
import type { Check } from './checks';

describe('pendingIds', () => {
  it('counts a fix as in place only when a check names that exact ID', () => {
    const checks: Check[] = [
      {
        group: 'Values',
        status: 'pass',
        title: 'untraced packages/ui/src/*.css matches 2 files',
        // An old glob can be * itself, which is a value, not a pattern for other IDs.
        inPlace: ['buildScript.add', 'untraced.retarget:src/*.css', 'untraced.retarget:*'],
      },
    ];
    const info = vi.spyOn(clack.log, 'info').mockClear();
    expect(
      pendingIds(checks, [
        'buildScript.add',
        'untraced.retarget:src/*.css',
        'untraced.retarget:*',
        // Another glob of the same kind, which doctor can't confirm it retargeted.
        'untraced.retarget:lib/*.css',
      ])
    ).toEqual(['untraced.retarget:lib/*.css']);
    expect(info).toHaveBeenCalledWith(
      "Already in place, so there's nothing to apply: buildScript.add, untraced.retarget:src/*.css, untraced.retarget:*"
    );
  });
});
