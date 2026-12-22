/**
 * The option registry: one row per option in `sections/`, the flags, config file schema, GitHub
 * Action inputs and types built from them, and `resolveOptions`, the one place that decides which
 * layer's value wins. Plain data and plain functions over it, because agents find a row by its
 * name: a builder or class would hide each option behind generic calls, and an adapter per source
 * would declare each option once per source again.
 */
export {
  type BranchDecisions,
  branchGlobMatcher,
  branchOption,
  decideBranchOptions,
  keepBranchDecisions,
} from './branchDecisions';
export { configurationSchema } from './configuration';
export { KNOWN_QUIRKS } from './quirks';
export { addMainOptions, inActionFlagOrder, parseMainCommand, readActionInputs } from './read';
export { DEFAULT_DIAGNOSTICS_FILE, DEFAULT_LOG_FILE, DEFAULT_STORYBOOK_LOG_FILE } from './readers';
export { requireProjectToken, resolveOptions } from './resolve';
export type { Configuration, Flags, Options } from './types.generated';
