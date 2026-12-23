import { pending, success } from './restoreWorkspace';

// `--patch-build` restores the workspace after the run through `ctx.log.info`, not a task renderer,
// so the CLI prints these as plain lines below the Clack frame.
export default { title: 'CLI/Tasks/RestoreWorkspace' };

export const Pending = () => pending().output;
export const Success = () => success().title;
