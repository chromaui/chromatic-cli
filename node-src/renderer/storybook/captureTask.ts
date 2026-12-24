import { Writable } from 'node:stream';

import { Context, Task } from '../../types';
import { TaskRenderer } from '../engine';
import { clackTaskLogRenderer } from '../engine/clack/taskLogRenderer';
import { intro } from '../index';
import { pkg } from './fixtures';
import { withOneTick } from './oneTick';
import { settle } from './settle';

// `wrap.ts` reads `process.stdout.columns` directly (independent of the sink), so line wrapping must
// be pinned per capture for deterministic output. 80 matches the sink width and `MAX_OPTIMAL_WIDTH`.
const CAPTURE_WIDTH = 80;

/** One task in a `captureSteps` sequence, driven the way `captureTask`'s arguments are. */
export interface CaptureStep {
  state: Task;
  startingState?: Task;
  makeRenderer?: (sink: Writable) => TaskRenderer;
  // The task finished, so `runTask` renders it through `succeed` even when its status is `error`,
  // such as a build Chromatic reports as failed. Otherwise the status picks the hook.
  finished?: boolean;
}

/**
 * Capture the real Clack renderer's output for a single task state, as a settled ANSI frame.
 *
 * Drives `renderer/index.ts`'s `intro` and `clackTaskLogRenderer` against an in-memory TTY sink, so
 * Storybook depicts exactly what users see at the terminal. No `outro` is emitted: a mid-pipeline
 * task leaves the frame open.
 *
 * @param state The `Task` state to render (`pending`, `updating`, `success`, `skipped` or `error`).
 * @param startingState The `Task` to render as the initial state. `success` and `error` tasks
 * overwrite the starting state, but the `update` task inherits the starting state's title.
 * Defaults to a generic "Starting task..." state.
 * @param makeRenderer Factory for the renderer to drive. Defaults to `clackTaskLogRenderer`;
 * animated renderers (e.g. `clackProgressBarRenderer`) pass their own factory.
 */
export function captureTask(
  state: Task,
  startingState?: Task,
  makeRenderer?: (sink: Writable) => TaskRenderer
): string {
  return captureSteps([{ state, startingState, makeRenderer }]);
}

/**
 * Capture several tasks in order into one frame, the way a run renders each step below the last.
 * Every step but the last should be finished (`success`, `skipped` or `error`), because only the
 * last step's animated renderer gets its one tick.
 *
 * @param steps The tasks to drive, in order, each as `captureTask` takes it.
 */
export function captureSteps(steps: CaptureStep[]): string {
  const { sink, read } = createSink();

  // Clack drops transient `.message()` output in non-TTY mode, gated on `process.env.CI === 'true'`.
  // Storybook is built in CI, so unset it during the sync `drive` call to force TTY rendering.
  // The window is `await`-free, so the reset is atomic even if Vite `load` hooks overlap.
  const previousCI = process.env.CI;
  const previousColumns = process.stdout.columns;
  process.env.CI = '';
  process.stdout.columns = CAPTURE_WIDTH;
  try {
    intro({ pkg } as Pick<Context, 'pkg'>, sink);
    // Fire animated renderers' interval once inside the same sync window, so a single bar/spinner
    // frame is captured deterministically (no real timer ever fires in this await-free drive).
    withOneTick(() => {
      for (const { state, startingState, makeRenderer = clackTaskLogRenderer, finished } of steps) {
        drive(makeRenderer(sink), state, startingState, finished);
      }
    });
  } finally {
    process.stdout.columns = previousColumns;
    // In-progress (`pending`/`updating`) frames never reach `succeed`/`fail`, so the spinner/progress
    // renderer's `clear()` never runs to detach the readline Clack's `start()` opened on `process.stdin`.
    // That lingering stdin handle keeps the `build-storybook` process's event loop alive, so the build
    // hangs to the CLI's 600s timeout and reports a false failure. `unref` lets the process exit while
    // the handle is still attached. The capture never reads stdin, so this is safe. When stdin is
    // redirected from a file (e.g. `< /dev/null`), it's an `fs.ReadStream` with no `unref`, and no
    // lingering handle to release. Node's types call stdin a socket, which always has `unref`, so this
    // type also allows a stream without it.
    const stdin: { unref?: () => void } = process.stdin;
    stdin.unref?.();
    // `process.env.CI = undefined` would coerce to the string "undefined" (truthy), so unset
    // explicitly when CI was absent to start with.
    if (previousCI === undefined) delete process.env.CI;
    else process.env.CI = previousCI;
  }

  return settle(read());
}

function drive(
  renderer: TaskRenderer,
  state: Task,
  startingState?: Task,
  finished?: boolean
): void {
  if (!startingState) {
    startingState = {
      status: 'pending',
      title: 'Generic starting state',
      output: 'Starting task...',
    };
  }
  // clack's taskLog requires starting before rendering success/error hooks, so we call `start`
  // first on success/error hooks
  if (finished) {
    renderer.start(startingState);
    renderer.succeed(state);
    return;
  }
  switch (state.status) {
    case 'pending': {
      renderer.start(state);
      return;
    }
    case 'updating': {
      renderer.start(startingState);
      renderer.update(state);
      return;
    }
    // `skipped` renders identically to `success` at runtime: build's `transitions.success` returns a
    // `skipped`-status state and `runTask` drives it through `renderer.succeed`.
    case 'success':
    case 'skipped': {
      renderer.start(startingState);
      renderer.succeed(state);
      return;
    }
    case 'error': {
      renderer.start(startingState);
      renderer.fail(state);
      return;
    }
    default: {
      // Any other status, or none: no story produces one, and Clack has no faithful rendering.
      return;
    }
  }
}

function createSink(): { sink: Writable; read: () => string } {
  let buffer = '';
  const sink = new Writable({
    write(chunk, _encoding, callback) {
      buffer += chunk.toString();
      callback();
    },
  });

  // Clack's `isTTY(output)` checks `output.isTTY === true`; `getColumns(output)` reads
  // `output.columns`. Flag the sink as an 80-column TTY so Clack renders the interactive path.
  Object.assign(sink, { isTTY: true, columns: CAPTURE_WIDTH, rows: 30 });

  return { sink, read: () => buffer };
}
