import type { ZodTypeAny } from 'zod';

import type { Flags } from './types.generated';

/** Why a row has no flag, config key or `Options` field, such as `notOn('becomes fromCI')`. */
export interface NotOn {
  readonly notOn: string;
}

/**
 * Says why an option isn't set from a surface.
 *
 * @param why The reason, for whoever reads the row.
 *
 * @returns The marker a row puts where the surface would be.
 */
export const notOn = (why: string): NotOn => ({ notOn: why });

/**
 * The type a field has in a generated interface, and whether it's optional. `yarn generate:options`
 * reads `type` through the TypeScript compiler; at runtime the object holds only `optional`.
 */
export interface FieldType<T, IsOptional extends boolean> {
  readonly optional: IsOptional;
  readonly type: T;
}

/**
 * A field that is always present, as in `branchName: string`.
 *
 * @returns The field's type, for the generator.
 */
export const required = <T>() => ({ optional: false }) as FieldType<T, false>;

/**
 * A field that can be missing, as in `log?: Logger`. Write `optional<T | undefined>()` when a
 * caller may also set it to `undefined`: under `exactOptionalPropertyTypes` the two differ.
 *
 * @returns The field's type, for the generator.
 */
export const optional = <T>() => ({ optional: true }) as FieldType<T, true>;

type AnyField = FieldType<unknown, boolean>;

/** A GitHub Action input named for its row, as `yarn generate:options` writes it to `action.yml`. */
export interface ActionInput {
  /** The input's description in `action.yml`, which the Marketplace page shows. */
  description: string;
  /** Read with `getMultilineInput`, one value per line. */
  multiline?: true;
}

/** The run the Action is in, for defaults that depend on it. */
interface ActionRun {
  /** The workflow runs for a GitHub merge queue (`merge_group`). */
  mergeQueue: boolean;
}

/** An option a user sets: each surface is stated, or ruled out with `notOn`. */
export interface UserOption {
  /** The flag as commander declares it, such as `--only-changed [branch]`. */
  flag: string | NotOn;
  /** The flag's text in `--help`. */
  help?: string;
  /** The flag can be set more than once; `Flags` holds every value. */
  repeatable?: true;
  /** The only values the flag takes; `Flags` holds one of them. */
  choices?: readonly string[];
  /**
   * The field's type in `Flags` when it isn't what the flag reads as: a string for a flag that
   * takes a value, a list for a repeatable one, and a boolean otherwise.
   */
  flagType?: FieldType<unknown, true>;
  /**
   * Reads the flag into `Options`, or says why `resolveOptions` doesn't. Without it, a repeatable
   * flag is a list of its non-empty values and any other flag is taken as it is; see
   * `node-src/options/readers.ts`. It returns undefined for an unset flag.
   */
  fromFlag?: ((value: never, flags: Flags) => unknown) | NotOn;
  /** The config file's key, checked with this schema. */
  config: ZodTypeAny | NotOn;
  /** Converts the config file's value to the unit `Options` uses. */
  fromConfig?: (value: never) => unknown;
  /**
   * Reads `run({ options })`'s value, which skips the flag and config readers, such as `true` and
   * `false` text as booleans. Without it, the value is taken as it is.
   */
  fromOverride?: (value: never) => unknown;
  /** The GitHub Action input, named as the row is. */
  action: ActionInput | NotOn;
  /**
   * The Action's fallback when neither the input nor the config file sets the option, in place of
   * the CLI's.
   */
  actionDefault?: (run: ActionRun) => unknown;
  /** The field in `Options`. */
  value: AnyField | NotOn;
  /** The field's doc comment in `Options`. */
  comment?: string;
}

/** An option only `run({ options })` sets, such as a callback. */
interface NodeApiOption {
  value: AnyField;
  nodeApiOnly: string;
  comment?: string;
}

/** An option the run works out from others, such as `fromCI`. */
interface DerivedOption {
  value: AnyField;
  derived: string;
  comment?: string;
}

export type Row = UserOption | NodeApiOption | DerivedOption;

type Kebab<S extends string> = S extends `${infer First}${infer Rest}`
  ? `${First extends Lowercase<First> ? First : `-${Lowercase<First>}`}${Kebab<Rest>}`
  : S;

/**
 * The flags a row may declare: its key in kebab case, as in `--only-changed` for `onlyChanged`,
 * with an optional short form, a `--no-` prefix and a value.
 */
type FlagFor<Key extends string> =
  `${'' | `-${string}, `}--${'' | 'no-'}${Kebab<Key>}${'' | ` ${string}`}`;

/**
 * Declares the options listed under one heading in `--help`. A flag that isn't its key in kebab
 * case fails to compile.
 *
 * @param heading The heading in `--help`, such as `TurboSnap:`.
 * @param rows One row per option, in the order help lists them.
 *
 * @returns The section.
 */
export function defineSection<const Rows extends Record<string, Row>>(
  heading: string,
  rows: Rows & { [Key in keyof Rows]: { flag?: FlagFor<Key & string> | NotOn } }
) {
  return { heading, rows: rows as Rows };
}

/**
 * Whether a row declares a flag.
 *
 * @param row The row.
 *
 * @returns True when the row has a flag to declare on the command.
 */
export const hasFlag = (row: Row): row is UserOption & { flag: string } =>
  'flag' in row && typeof row.flag === 'string';

/**
 * Whether a row has a config file key.
 *
 * @param row The row.
 *
 * @returns True when the row has a schema for the config file.
 */
export const hasConfig = (row: Row): row is UserOption & { config: ZodTypeAny } =>
  'config' in row && !('notOn' in row.config);

/**
 * Whether a row has a GitHub Action input.
 *
 * @param row The row.
 *
 * @returns True when the row has an input to read in the Action.
 */
export const hasActionInput = (row: Row): row is UserOption & { action: ActionInput } =>
  'action' in row && !('notOn' in row.action);
