import { captureTask } from '../../renderer/storybook/captureTask';
import { pending, success } from './prepareWorkspace';

// Node-side scenarios for the prepareWorkspace task, which `--patch-build` runs first. The `?clack`
// Vite plugin runs this module in Node, renders each export through the real Clack task-log
// renderer, and hands the resulting ANSI strings to the browser story (`prepareWorkspace.stories.ts`).

const options = { patchBaseRef: 'main', patchHeadRef: 'feature' };
const mergeBase = '3f35708745837024bec510c0e5d8a3ac00ba6467';

export const Pending = () => captureTask(pending());

export const Success = () => captureTask(success({ options, mergeBase } as any), pending());
