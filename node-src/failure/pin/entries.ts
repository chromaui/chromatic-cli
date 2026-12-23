/**
 * Runs the `chromatic` command's and the GitHub Action's mains in a fresh project, as `run.ts`
 * runs `run()`, and records how they ended.
 */
import { vi } from 'vitest';

import { type BuildRow, inProject, type Outcome, setVariables } from './run';

/**
 * Runs the CLI's `main` from `bin-src/main.ts` in a fresh project, as `chromatic` with these
 * arguments does, with `process.exit` stubbed. The pin file mocks `index.ts` with `spiedRun`.
 *
 * @param argv The arguments after `chromatic`.
 * @param input The failure path.
 *
 * @returns How the CLI ended. `experimental_onTaskError` is never set from the CLI.
 */
export async function runCli(
  argv: string[],
  input: BuildRow
): Promise<Omit<Outcome, 'onTaskError'>> {
  const { main } = await import('../../../bin-src/main');
  const { run } = await import('../../index');
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  vi.mocked(run).mockClear();
  try {
    const { lines, box, ...ended } = await inProject(input, async () => {
      process.exitCode = undefined;
      await main(argv);
      return process.exitCode;
    });
    const failed = vi.mocked(run).mock.settledResults.some(({ type }) => type === 'rejected');
    return {
      ...(ended.thrown === undefined ? {} : { thrown: ended.thrown }),
      exitCode: ended.result,
      sentry: ended.sentry,
      print: printedByMain(lines, box, failed),
    };
  } finally {
    process.exitCode = undefined;
    exit.mockRestore();
  }
}

/**
 * What the CLI printed: the debug box, the error as `main`'s catch prints it when `run()` rejected,
 * or else only the task's own output.
 *
 * @param lines What the run printed.
 * @param box Whether the debug box printed.
 * @param failed Whether `run()` rejected.
 *
 * @returns The kind of output.
 */
function printedByMain(lines: string[], box: boolean, failed: boolean): Outcome['print'] {
  if (box) return 'box';
  if (!failed) return 'task';
  return lines.at(-1)?.startsWith('Error: ') ? 'error-prefixed' : 'message';
}

/**
 * `index.ts` with `run` wrapped in a spy, so `runCli` can tell whether it rejected.
 *
 * @param importOriginal Loads the real `index.ts`.
 *
 * @returns The module to mock `index.ts` with.
 */
export async function spiedRun(importOriginal: <T>() => Promise<T>) {
  const actual = await importOriginal<typeof import('../../index')>();
  return { ...actual, run: vi.fn(actual.run) };
}

/**
 * Runs the GitHub Action's `action-src/main.ts` for an event, in a fresh project, with the real
 * `@actions/core`, and waits for it to exit. Call it on a fresh module registry
 * (`vi.resetModules()`, then import this file), since the Action runs when it loads.
 *
 * @param context The `context` the pin file's `@actions/github` mock returns, which the run fills.
 * @param event The workflow's event, as `@actions/github`'s `context` has it.
 * @param inputs The Action's inputs, as a workflow's `with:` sets them.
 * @param input The failure path.
 *
 * @returns How the Action ended, and the messages it failed or annotated errors with.
 */
export async function runAction(
  context: Record<string, any>,
  event: Record<string, any>,
  inputs: Record<string, string>,
  input: BuildRow
): Promise<Omit<Outcome, 'onTaskError'> & { errors: string[] }> {
  for (const key of Object.keys(context)) Reflect.deleteProperty(context, key);
  Object.assign(context, { sha: 'abc', ref: 'refs/heads/main', payload: {} }, event);
  const commands: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    commands.push(String(chunk));
    return true;
  });
  const { promise: exitCode, resolve: exited } = Promise.withResolvers<number | undefined>();
  const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exited(code ?? (process.exitCode as number | undefined));
  }) as never);
  const variables = { CI: 'true', GITHUB_EVENT_NAME: String(event.eventName), ...input.variables };
  try {
    const { box, ...ended } = await inProject({ ...input, variables }, async () => {
      const all = Object.entries({ workingDir: process.cwd(), ...inputs });
      const restore = setVariables(
        Object.fromEntries(all.map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value]))
      );
      try {
        process.exitCode = undefined;
        await import('../../../action-src/main');
        return await exitCode;
      } finally {
        restore();
      }
    });
    const errors = commands
      .filter((command) => command.startsWith('::error::'))
      .map((command) => command.slice('::error::'.length).split(/%0A|\n/)[0]);
    return {
      ...(ended.thrown === undefined ? {} : { thrown: ended.thrown }),
      exitCode: ended.result,
      sentry: ended.sentry,
      print: box ? 'box' : 'task',
      errors,
    };
  } finally {
    process.exitCode = undefined;
    exit.mockRestore();
    write.mockRestore();
  }
}
