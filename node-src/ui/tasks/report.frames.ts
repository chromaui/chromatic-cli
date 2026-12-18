import { fallbackFailureState } from '../../renderer/engine';
import { captureTask } from '../../renderer/storybook/captureTask';
import { pending, success } from './report';

// Node-side scenarios for the report task. The `?clack` Vite plugin runs this module in Node,
// renders each export through the real Clack task-log renderer, and hands the resulting ANSI
// strings to the browser story (`report.stories.ts`).

export const Pending = () => captureTask(pending());

export const Success = () =>
  captureTask(success({ reportPath: './chromatic-test-report.xml' } as any), pending());

// No explicit `failure` transition, so this is the fallback state `runTask` derives at runtime.
export const Failed = () =>
  captureTask(
    fallbackFailureState(pending().title, new Error('Failed to fetch build results')),
    pending()
  );
