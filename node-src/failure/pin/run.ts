/**
 * Runs a build through `run()` from `chromatic/node` and records how it failed: the exit code, the
 * events that left Sentry's real `beforeSend`, what printed, and whether `experimental_onTaskError`
 * fired. A pin file mocks `node-fetch`, `renderer/steps`, `lib/checkForUpdates` and `@sentry/node`
 * with the factories here, so a row runs only the steps it names against a fake index. Each row runs
 * in a temporary project.
 */
import { rmSync } from 'fs';
import { stripVTControlCharacters } from 'util';
import { vi } from 'vitest';

import { decideBranchOptions, keepBranchDecisions } from '../../options';
import type { Step } from '../../renderer/steps';
import type { Context, Options } from '../../types';
import { makeProject, type Project } from './__fixtures__/project';
import { sentEvents } from './sentry';

/** What the fake index answers an operation with: data, GraphQL errors, an HTTP status, or a throw. */
export type Answer =
  | { data: unknown }
  | { errors: { message: string; extensions?: Record<string, unknown> }[] }
  | { status: number }
  | { throws: Error };

/** One failure path, as a user or the Visual Tests addon starts it. */
export interface BuildRow extends Project {
  /** The steps to run, by name, or steps of the row's own. Others are left out. */
  steps: (string | Step)[];
  /** Fills in what earlier steps would have set, such as `ctx.git`, before the steps run. */
  prepare?: (ctx: Context, directory: string) => unknown;
  /**
   * The fake index's answers, by operation name, and `upload` for every upload to storage. Any other
   * request fails the row.
   */
  index?: Record<string, Answer | ((variables: Record<string, any>) => Answer)>;
  /** More CLI arguments, after `--project-token`. */
  argv?: string[];
  /** False to leave out `--project-token`. */
  token?: false;
  /** Variables set for the run, such as `CI`. */
  variables?: Record<string, string>;
  /** More options, as the Visual Tests addon passes them. */
  options?: Partial<Options>;
  /**
   * Words the run prints to explain how it ended, such as a build's result, when they aren't the
   * thrown error's message.
   */
  says?: string;
}

/** How a run ended, as the user, CI, Sentry and the Visual Tests addon see it. */
export interface Outcome {
  /** The error the steps threw, as `name: message`, before runBuild rewrote it. */
  thrown?: string;
  /** The code `run()` resolves with, or the exit code a main sets. */
  exitCode: number | undefined;
  /** The events Sentry sent, by type, with the fingerprint a capture set. */
  sentry: string[];
  /**
   * What explains the failure on the console: `box` for the debug box, `task` for the task's own
   * message (the thrown error's message, or the row's `says`), `message` for the error's message
   * alone and `error-prefixed` for `Error: ` and the message, as a main prints them, or `nothing`,
   * such as for an abort.
   */
  print: 'box' | 'task' | 'message' | 'error-prefixed' | 'nothing';
  /** Whether `experimental_onTaskError` fired. */
  onTaskError: boolean;
}

const TOKEN = ['--project-token', 'chpt_pin'];

/** The row running now, kept on the global object like the Sentry recorder's events. */
interface Current {
  row: BuildRow;
  directory: string;
  /** What the row's steps threw. */
  thrown?: string;
  /** The operations the row sent that it has no answers for. */
  unanswered: string[];
}

// A pin that reloads modules, such as the Action's, gets a fresh copy of this file, while the
// mocked `node-fetch` keeps reading the first one.
const current: Current = ((globalThis as any)[Symbol.for('chromatic.failurePin.current')] ??= {
  row: { steps: [] },
  directory: '',
  unanswered: [],
});

// A GraphQL error is a plain object with a name and a message.
const describeError = (error: any) =>
  typeof error?.message === 'string'
    ? `${error.name}: ${error.message.split('\n')[0]}`
    : String(error);

/**
 * The operation a request to the index names, and its variables. Anything but a GraphQL request,
 * such as a presigned upload to storage, is named `upload`.
 *
 * @param body The request's body.
 *
 * @returns The operation's name and variables.
 */
function readRequest(body: unknown): { name: string; variables: Record<string, any> } {
  if (typeof body !== 'string') return { name: 'upload', variables: {} };
  const { query, variables = {} } = JSON.parse(body);
  return { name: /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? query, variables };
}

/**
 * The fake index's response to one request, as `node-fetch` resolves it.
 *
 * @param url The request's URL.
 * @param body The request's body.
 *
 * @returns The response.
 */
function answerRequest(url: string, body: unknown) {
  const { name, variables } = readRequest(body);
  const entry = current.row.index?.[name];
  // Answers at once, without the retries a thrown error gets, and fails the row afterwards.
  if (!entry) {
    current.unanswered.push(name);
    return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Unanswered' }] }) };
  }
  const answer = typeof entry === 'function' ? entry(variables) : entry;
  if ('throws' in answer) throw answer.throws;
  const status = 'status' in answer ? answer.status : 200;
  const ok = status < 400;
  const text = async () => JSON.stringify(answer);
  return { url, ok, status, statusText: ok ? 'OK' : 'Error', json: async () => answer, text };
}

/**
 * `node-fetch` answering the index's GraphQL operations from the current row.
 *
 * @param importOriginal Loads the real `node-fetch`.
 *
 * @returns The module to mock `node-fetch` with.
 */
export async function fakeIndex(importOriginal: <T>() => Promise<T>) {
  const actual = await importOriginal<typeof import('node-fetch')>();
  return { ...actual, default: vi.fn(fakeFetch) };
}

// A declaration, so `fakeIndex` can use it while this file is still loading: the code under test
// can import `node-fetch` while this file's own imports load.
async function fakeFetch(
  url: string,
  init: { body?: string | { values(): Iterable<string | Blob> } } = {}
) {
  // node-fetch reads an upload's files as it sends them. Read them too, or the code under test
  // can delete a file once its upload ends, before the file's read stream opens it.
  if (typeof init.body === 'object') {
    for (const value of init.body.values()) {
      if (typeof value !== 'string') await value.arrayBuffer();
    }
  }
  return answerRequest(url, init.body);
}

/**
 * `runSteps` running only the current row's steps, after its `prepare`, and keeping what they threw.
 *
 * @param importOriginal Loads the real `renderer/steps`.
 *
 * @returns The module to mock `renderer/steps` with.
 */
export async function rowSteps(importOriginal: <T>() => Promise<T>) {
  const actual = await importOriginal<typeof import('../../renderer/steps')>();
  return {
    ...actual,
    runSteps: async (ctx: Context, steps: Step[]) => {
      await current.row.prepare?.(ctx, current.directory);
      const selected = current.row.steps.map((wanted) => {
        if (typeof wanted !== 'string') return wanted;
        const found = steps.find((candidate) => candidate.name === wanted);
        if (!found) throw new Error(`runBuild has no step named ${wanted}`);
        return found;
      });
      try {
        await actual.runSteps(ctx, selected);
      } catch (error) {
        current.thrown = describeError(error);
        throw error;
      }
    },
  };
}

// Keeps what the CLI's logger prints, instead of printing it.
function captureConsole() {
  const lines: string[] = [];
  const spies = (['log', 'info', 'warn', 'debug', 'error'] as const).map((type) =>
    vi.spyOn(console, type).mockImplementation((...messages) => {
      lines.push(stripVTControlCharacters(messages.join(' ')));
    })
  );
  const restore = () => {
    for (const spy of spies) spy.mockRestore();
  };
  return { lines, restore };
}

const quiet = { start: vi.fn(), update: vi.fn(), succeed: vi.fn(), fail: vi.fn() };

/**
 * A step that throws what `fail` returns, as a step's own code would.
 *
 * @param fail Builds the thrown value.
 *
 * @returns The step.
 */
export function throwing(fail: () => unknown): Step {
  return {
    name: 'build',
    title: 'Pinned step',
    renderer: () => quiet,
    transitions: {
      pending: () => ({ status: 'pending', title: 'Pinned step' }),
      success: () => ({ status: 'success', title: 'Pinned step' }),
    },
    extractInput: () => ({}),
    run: async () => {
      throw fail();
    },
  };
}

/**
 * Sets what gitInfo would have, for a row that starts after it: the git fields, on branch `main`,
 * and the branch options decided for that branch.
 *
 * @param ctx The run's context.
 * @param git More git fields, such as `changedFiles`.
 */
export function afterGitInfo(ctx: Context, git: Partial<Context['git']> = {}) {
  const rootPath = process.cwd();
  ctx.git = {
    branch: 'main',
    commit: 'abc',
    committedAt: 0,
    fromCI: false,
    rootPath,
    ...git,
  };
  keepBranchDecisions(ctx, decideBranchOptions(ctx.options, 'main'));
}

/**
 * Sets variables for a run, such as `CI`.
 *
 * @param variables The variables and their values.
 *
 * @returns A function that puts back what they were.
 */
export function setVariables(variables: Record<string, string>) {
  const before = Object.keys(variables).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, variables);
  return () => {
    for (const [name, value] of before) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  };
}

/**
 * The marker every debug box prints, which nothing else prints.
 */
export const DEBUG_BOX = 'Please provide us with the above CLI output';

/**
 * What a run printed to explain its failure, before a main adds its own message.
 *
 * @param lines What the run printed.
 *
 * @returns `box`, `task` when the thrown error's message or the row's `says` printed, or `nothing`.
 */
function printed(lines: string[]): Outcome['print'] {
  if (lines.some((line) => line.includes(DEBUG_BOX))) return 'box';
  // The captured lines have their colors stripped, and a message can carry them, as with FORCE_COLOR.
  const says = stripVTControlCharacters(
    current.row.says ?? current.thrown?.slice(current.thrown.indexOf(': ') + 2) ?? ''
  );
  return says && lines.some((line) => line.includes(says)) ? 'task' : 'nothing';
}

/**
 * Starts a run in a fresh project for the row and records how it ended.
 *
 * @param input The failure path.
 * @param start Starts the run in the project, as an entry point does.
 *
 * @returns How the run ended, and what `start` returned.
 */
export async function inProject<T>(input: BuildRow, start: () => Promise<T>) {
  Object.assign(current, { row: input, thrown: undefined, unanswered: [] });
  current.directory = makeProject(input);
  const restoreVariables = setVariables(input.variables ?? {});
  const previous = process.cwd();
  const { lines, restore } = captureConsole();
  // The CLI's logger adds a rejection listener each run.
  const listeners = new Set(process.listeners('unhandledRejection'));
  process.chdir(current.directory);
  try {
    const result = await start();
    if (current.unanswered.length > 0) {
      const operations = current.unanswered.join(', ');
      throw new Error(`The row sent operations it has no answers for: ${operations}`);
    }
    return {
      result,
      lines,
      print: printed(lines),
      thrown: current.thrown,
      sentry: await sentEvents(),
    };
  } finally {
    process.chdir(previous);
    restore();
    restoreVariables();
    for (const listener of process.listeners('unhandledRejection')) {
      if (!listeners.has(listener)) process.removeListener('unhandledRejection', listener);
    }
    rmSync(current.directory, { recursive: true, force: true });
  }
}

/**
 * Runs a build of a fresh project through `run()` with the row's steps, as the Visual Tests addon
 * does, so `experimental_onTaskError` can fire.
 *
 * @param input The failure path.
 *
 * @returns How the run ended.
 */
export async function runBuild(input: BuildRow): Promise<Outcome> {
  const { run } = await import('../../index');
  const onTaskError = vi.fn();
  const { result, print, ...ended } = await inProject(input, () =>
    run({
      argv: [...(input.token === false ? [] : TOKEN), ...(input.argv ?? [])],
      options: { experimental_onTaskError: onTaskError, ...input.options },
    })
  );
  return {
    ...(ended.thrown === undefined ? {} : { thrown: ended.thrown }),
    exitCode: result.code,
    sentry: ended.sentry,
    print,
    onTaskError: onTaskError.mock.calls.length > 0,
  };
}
