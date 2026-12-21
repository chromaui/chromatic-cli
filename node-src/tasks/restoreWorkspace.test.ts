import { describe, expect, it, vi } from 'vitest';

import type { Repository, RestorePoint } from '../git';
import * as worktree from '../git/worktree';
import { installDependencies as unmockedInstallDependencies } from '../lib/installDependencies';
import TestLogger from '../lib/testLogger';
import { runRestoreWorkspace } from './restoreWorkspace';

vi.mock('../git/worktree');
vi.mock('../lib/installDependencies');

const restoreWorkspace = vi.mocked(worktree.restoreWorkspace);
const discardChanges = vi.mocked(worktree.discardChanges);
const installDependencies = vi.mocked(unmockedInstallDependencies);

const restorePoint = { branch: 'feature' } as RestorePoint;
const repository = {} as Repository;

describe('runRestoreWorkspace', () => {
  it('restores the checkout, reinstalls dependencies and discards their changes', async () => {
    const ctx = { log: new TestLogger(), repository };

    await runRestoreWorkspace(ctx, restorePoint);

    expect(restoreWorkspace).toHaveBeenCalledWith(repository, restorePoint);
    expect(discardChanges).toHaveBeenCalledWith(repository);
    expect(installDependencies).toHaveBeenCalled();
  });

  it('checks out the restore point before discarding lockfile changes', async () => {
    const order: string[] = [];
    restoreWorkspace.mockImplementation(async () => {
      order.push('restoreWorkspace');
    });
    installDependencies.mockImplementation(async () => {
      order.push('installDependencies');
      return {} as Awaited<ReturnType<typeof unmockedInstallDependencies>>;
    });
    discardChanges.mockImplementation(async () => {
      order.push('discardChanges');
    });
    const ctx = { log: new TestLogger(), repository };

    await runRestoreWorkspace(ctx, restorePoint);

    expect(order).toEqual(['restoreWorkspace', 'installDependencies', 'discardChanges']);
  });
});
