import path from 'node:path';

import dotenv from 'dotenv';

type Environment = Record<string, string | undefined>;

/**
 * The environment a build from directory sees: the variables already set plus its .env, loaded the
 * way the CLI loads it for a build, so DOTENV_CONFIG_PATH, encoding and override still apply. init
 * and doctor call this because the CLI doesn't load the token for them: they check a project that
 * may not be the folder they run in.
 *
 * @param directory The project's directory.
 *
 * @returns The variables a build from there sees.
 */
export function projectEnvironment(directory: string): Environment {
  const { DOTENV_PATH, DOTENV_CONFIG_PATH } = process.env;
  // dotenv reads an empty path as its default, .env.
  const configured = (DOTENV_PATH ?? DOTENV_CONFIG_PATH) || '.env';
  // dotenv expands a path starting with ~ itself.
  const file = configured.startsWith('~') ? configured : path.resolve(directory, configured);
  const environment: Environment = { ...process.env };
  dotenv.config({ path: file, processEnv: environment, quiet: true });
  return environment;
}
