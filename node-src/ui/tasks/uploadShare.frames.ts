import { fallbackFailureState } from '../../renderer/engine';
import { clackProgressBarRenderer } from '../../renderer/engine/clack/progressRenderer';
import { captureTask } from '../../renderer/storybook/captureTask';
import { starting, success } from './uploadShare';

// Node-side scenarios for the share upload task. The `?clack` Vite plugin runs this module in Node,
// renders each export through the real Clack progress-bar renderer, and hands the resulting ANSI
// strings to the browser story (`uploadShare.stories.ts`).

const ctx = { options: {} } as any;
const pending = starting(ctx);

export const Starting = () => captureTask(pending, undefined, clackProgressBarRenderer);

// The share task reports bytes without a text label, so the bar keeps the task's title as its
// label. ~42% of the way.
export const Uploading = () =>
  captureTask(
    {
      status: 'updating',
      title: pending.title,
      progress: { progress: 42, total: 100, unit: 'bytes' },
    },
    pending,
    clackProgressBarRenderer
  );

export const Success = () => captureTask(success(ctx), pending, clackProgressBarRenderer);

// The share task has no `failure` transition, so runTask falls back to the pending title.
export const Failed = () =>
  captureTask(
    fallbackFailureState(pending.title, new Error('Error uploading main.js')),
    pending,
    clackProgressBarRenderer
  );
