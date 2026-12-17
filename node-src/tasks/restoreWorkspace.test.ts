import { describe, expect, it, vi } from 'vitest';

import * as git from '../git/git';
import { installDependencies as unmockedInstallDependencies } from '../lib/installDependencies';
import TestLogger from '../lib/testLogger';
import { runRestoreWorkspace } from './restoreWorkspace';

vi.mock('../git/git');
vi.mock('../lib/installDependencies');

const restoreCheckout = vi.mocked(git.restoreCheckout);
const discardChanges = vi.mocked(git.discardChanges);
const installDependencies = vi.mocked(unmockedInstallDependencies);

const restorePoint = { branch: 'feature' };

describe('runRestoreWorkspace', () => {
  it('discards changes, checks out the restore point and reinstalls dependencies', async () => {
    const ctx = { log: new TestLogger() } as any;

    await runRestoreWorkspace(ctx, restorePoint);

    expect(discardChanges).toHaveBeenCalledTimes(2);
    expect(restoreCheckout).toHaveBeenCalledWith(ctx, restorePoint);
    expect(installDependencies).toHaveBeenCalled();
  });

  it('checks out the restore point before discarding lockfile changes', async () => {
    const order: string[] = [];
    restoreCheckout.mockImplementation(async () => {
      order.push('restoreCheckout');
      return '';
    });
    discardChanges.mockImplementation(async () => {
      order.push('discardChanges');
      return '';
    });
    const ctx = { log: new TestLogger() } as any;

    await runRestoreWorkspace(ctx, restorePoint);

    expect(order).toEqual(['discardChanges', 'restoreCheckout', 'discardChanges']);
  });
});
