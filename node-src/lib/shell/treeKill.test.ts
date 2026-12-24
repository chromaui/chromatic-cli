import { type ChildProcess, type ChildProcessWithoutNullStreams, spawn } from 'child_process';
import { afterEach, describe, expect, it } from 'vitest';

import { treeKill } from './treeKill';

function pidIsAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function spawnTree(): Promise<{
  parent: ChildProcessWithoutNullStreams;
  parentPid: number;
  childPid: number;
}> {
  return new Promise((resolve, reject) => {
    const parent = spawn('node', [
      '-e',
      `
      const { spawn } = require('child_process');
      const child = spawn('sleep', ['60']);
      process.stdout.write('parent:' + process.pid + ' child:' + child.pid + '\\n');
      process.stdin.on('data', () => process.stdout.write('pong\\n'));
      setInterval(() => {}, 60000);
      `,
    ]);

    parent.stdout.on('data', (data) => {
      const match = data.toString().match(/parent:(\d+) child:(\d+)/);
      if (match) {
        resolve({ parent, parentPid: Number(match[1]), childPid: Number(match[2]) });
      }
    });

    parent.on('error', reject);
  });
}

const processesToCleanup: ChildProcess[] = [];

afterEach(() => {
  for (const proc of processesToCleanup) {
    try {
      proc.kill('SIGKILL');
    } catch {
      // already dead
    }
  }
  processesToCleanup.length = 0;
});

describe('treeKill', () => {
  it('kills child processes but not the root pid', { timeout: 10_000 }, async () => {
    const { parent, parentPid, childPid } = await spawnTree();
    processesToCleanup.push(parent);

    expect(pidIsAlive(parentPid)).toBe(true);
    expect(pidIsAlive(childPid)).toBe(true);

    // A killed root never runs again, so a reply to a ping sent after treeKill proves it was spared.
    const reply = new Promise((resolve) => {
      parent.stdout.on('data', (data) => {
        if (data.toString().includes('pong')) resolve('pong');
      });
      parent.once('exit', () => resolve('exited'));
    });
    parent.stdin.on('error', () => {}); // Writing to a killed root's stdin fails.

    await treeKill(parentPid);

    // A killed child still answers signal 0 until it has exited and its parent has reaped it,
    // which a busy machine can delay well past 100 ms.
    await expect.poll(() => pidIsAlive(childPid), { timeout: 5000 }).toBe(false);

    parent.stdin.write('ping\n');
    await expect(reply).resolves.toBe('pong');
  });

  it('does not throw for a non-existent pid', async () => {
    await expect(treeKill(2_147_483_647)).resolves.toBeUndefined();
  });
});
