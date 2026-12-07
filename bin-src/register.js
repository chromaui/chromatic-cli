#!/usr/bin/env node

import { SubcommandFailure } from './subcommandFailure';

const commands = {
  'generate-manifest': () =>
    import('./generateManifest').then(({ main }) => main(process.argv.slice(3))),
  doctor: () => import('./doctor').then(({ main }) => main(process.argv.slice(3))),
  init: () => import('./setup/init').then(({ main: initMain }) => initMain(process.argv.slice(3))),
  main: () => import('./main').then(({ main }) => main(process.argv.slice(2))),
  'react-native-build': () =>
    import('./reactNativeBuild').then(({ main }) => main(process.argv.slice(3))),
  trace: () => import('./trace').then(({ main: traceMain }) => traceMain(process.argv.slice(3))),
  'turbosnap-manifest': () =>
    import('./turbosnapManifest').then(({ main }) => main(process.argv.slice(3))),
  'trim-stats-file': () =>
    import('./trimStatsFile').then(({ main: trimMain }) => trimMain(process.argv.slice(3))),
};

// `-h` or `--help` anywhere before `--` shows help instead of running the command. meow shows help
// only when `--help` is the only argument, so pass it just that.
const command = commands[process.argv[2]] ? process.argv[2] : 'main';
const argsStart = command === 'main' ? 2 : 3;
const args = process.argv.slice(argsStart);
const flags = args.includes('--') ? args.slice(0, args.indexOf('--')) : args;
if (flags.includes('-h') || flags.includes('--help')) {
  process.argv = [...process.argv.slice(0, argsStart), '--help'];
}

// The only place a subcommand's own failures are handled: subcommands throw, and lint bans
// `console.error`, `process.exit`, and `process.exitCode` in them. (meow still exits by itself for
// `--help` and unknown flags.) Print only the message: an error object can carry environment
// variables (`envPairs`), response headers, and other details that must not end up in CI logs.
// init and doctor take the project token from the .env of the project they set up or check
// (projectEnvironment in node-src/lib/projectToken.ts), which may not be this folder. They still
// load this folder's other settings, such as CHROMATIC_INDEX_URL, where a variable already set wins.
const loadEnvironment = ['init', 'doctor'].includes(command)
  ? () =>
      import('dotenv').then(({ default: dotenv }) => {
        // Load into a copy, so dotenv decides which value wins (DOTENV_CONFIG_OVERRIDE included),
        // then take its result for every variable but the token.
        const settings = { ...process.env };
        dotenv.config({ processEnv: settings, quiet: true });
        for (const [name, value] of Object.entries(settings)) {
          // dotenv reads its own settings, such as DOTENV_CONFIG_OVERRIDE, before it loads .env, so
          // they don't apply to a build from there; keep them out of projectEnvironment's load too.
          if (name !== 'CHROMATIC_PROJECT_TOKEN' && !name.startsWith('DOTENV_')) {
            process.env[name] = value;
          }
        }
      })
  : () => import('dotenv/config');
const run = () => loadEnvironment().then(commands[command]);
// eslint-disable-next-line unicorn/prefer-top-level-await -- tsdown builds this into CJS, which can't use top-level await (INVALID_TLA_FORMAT)
run().catch((err) => {
  console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = err instanceof SubcommandFailure ? err.exitCode : 1;
});
