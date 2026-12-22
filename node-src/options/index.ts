/**
 * The option registry: one row per option in `sections/`, and the flags, config file schema, GitHub
 * Action inputs and types built from them. Plain data and plain functions over it, because agents find a row by its
 * name; a builder or class would hide each option behind generic calls.
 */
export { configurationInOptionUnits, configurationSchema } from './configuration';
export { KNOWN_QUIRKS } from './quirks';
export { addMainOptions, parseMainCommand, readActionInputs } from './read';
export type { Configuration, Flags, Options } from './types.generated';
