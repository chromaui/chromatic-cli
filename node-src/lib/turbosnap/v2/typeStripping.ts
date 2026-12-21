import pLimit from 'p-limit';
import xxHashWasm from 'xxhash-wasm';

import { AbsolutePath, Stats } from '../../../types';
import typeStrippingSkipped from '../../../ui/messages/warnings/typeStrippingSkipped';
import { FileHash, FilePath } from './graph';
import { ManifestInput } from './manifestInput';
import { normalizeStatsPath } from './paths';
import { ProjectFiles } from './projectFiles';
import { locateOnDiskFiles } from './statsGraph';
import { TypeStripper } from './typeStripper';

const TYPESCRIPT_FILE = /\.(?:ts|tsx|mts|cts)$/;
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const IN_NODE_MODULES = /[/\\]node_modules[/\\]/;

/**
 * Files larger than this are hashed as they are. Stripping holds the whole file and esbuild's output
 * in memory at once, which a large generated file should not cost.
 *
 * @internal Exported only for its unit tests, which build a file just over it.
 */
export const MAX_STRIPPED_FILE_SIZE = 2 * 1024 * 1024;

/**
 * How many files are read and stripped at once. esbuild's one process strips requests in parallel,
 * so a few dozen in flight pays: on 750 files, 32 at once took about a fifth of the time 1 at a
 * time did.
 */
const STRIP_CONCURRENCY = 32;

/**
 * Why type stripping was skipped for a whole build: each is a way for a TypeScript type to reach the
 * rendered output, which a hash of the stripped code could not see change.
 *
 * - `vue`: Vue compiles `defineProps<Props>()` into runtime props from the type, even one imported
 *   from a `.ts` file.
 * - `decorators`: decorator metadata, Angular's included, can record a constructor parameter's type.
 * - `argTypesRegex`: Storybook adds an action for each matching prop that docgen reads off the
 *   component's prop types, so a new `on*` prop in a type changes the args a story renders with.
 * - `esbuild-not-found`: neither the project nor its Storybook resolves an esbuild that loads.
 */
export type TypeStrippingSkipReason = 'vue' | 'decorators' | 'argTypesRegex' | 'esbuild-not-found';

/** Why one TypeScript file was hashed as it is while the rest of the build was stripped. */
type HashedAsIsReason = 'too-large' | 'parse-error' | 'decorators';

/**
 * How TypeScript files were hashed when `CHROMATIC_TURBOSNAP_STRIP_TYPES` asked for their types to be
 * stripped. A diagnostic record for the S3 manifest; it feeds no hash.
 */
export type TypeStrippingReport =
  | {
      status: 'applied';
      esbuildVersion: string;
      strippedFiles: number;
      hashedAsIs: Record<FilePath, HashedAsIsReason>;
    }
  | { status: 'skipped'; reason: TypeStrippingSkipReason; file?: FilePath };

type AppliedReport = Extract<TypeStrippingReport, { status: 'applied' }>;

type StripOutcome = { hash: FileHash } | { asIs: HashedAsIsReason };

/** Strips a file once and remembers the outcome. Undefined when the file cannot be read. */
type StripOnce = (absolutePath: AbsolutePath, code?: string) => Promise<StripOutcome | undefined>;

type StripInput = Pick<ManifestInput, 'projectFiles' | 'projectRoot' | 'configDir' | 'log'>;

interface StripResult {
  projectFiles: ProjectFiles;
  report: TypeStrippingReport;
}

/**
 * Locates the graph's on-disk files and, when `stripTypes` asks, wraps the project's files so
 * TypeScript files hash with their types stripped. Decided from the graph before anything is hashed,
 * so every graph file of the build is hashed one way; see `withTypesStripped`.
 *
 * Both happen in one call because `buildManifestFromStats` is at ESLint's `max-statements` limit,
 * so the stripping step cannot add a statement there.
 *
 * @param stats The stats file, its paths already rebased.
 * @param input Where the project is and what to read it with.
 *
 * @returns The graph's on-disk files, the input to hash with, and how TypeScript files were hashed.
 */
export async function locateGraphFiles(
  stats: Stats,
  input: ManifestInput
): Promise<{
  graphFiles: Map<FilePath, AbsolutePath>;
  hashingInput: ManifestInput;
  typeStripping?: TypeStrippingReport;
}> {
  const graphFiles = locateOnDiskFiles(stats, input);
  if (!input.stripTypes) return { graphFiles, hashingInput: input };

  const { projectFiles, report } = await withTypesStripped(input, graphFiles.values());
  return { graphFiles, hashingInput: { ...input, projectFiles }, typeStripping: report };
}

/**
 * Experimental, behind `CHROMATIC_TURBOSNAP_STRIP_TYPES`. Wraps the project's files so `hashAll`
 * hashes every `.ts`, `.tsx`, `.mts` and `.cts` file with its types, comments and formatting
 * stripped by the project's own esbuild, and every other file as it is. An edit to types or comments
 * alone then recaptures no stories; any change to the code that runs still does.
 *
 * Stripping is skipped for the whole build, with a warning, wherever a type can reach the rendered
 * output; see `TypeStrippingSkipReason`. The checks read the graph before anything is hashed, so all
 * of a build's graph files are hashed one way. A file that is too large or does not parse is hashed
 * as it is, which can only recapture more, and so is a decorated file outside the graph.
 *
 * Turning stripping on or off moves the hash of every TypeScript file, so the first build after the
 * switch is compared against ancestors hashed the other way. Every CI job of a project should set
 * the variable the same way.
 *
 * @param input Where the project is and what to read it with.
 * @param graphFiles The absolute path of every on-disk file in the stats graph.
 *
 * @returns The files to hash with, and the report for the manifest.
 */
async function withTypesStripped(
  input: StripInput,
  graphFiles: Iterable<AbsolutePath>
): Promise<StripResult> {
  const files = [...graphFiles];

  const vueFile = files.find((absolutePath) => absolutePath.endsWith('.vue'));
  if (vueFile) return skipped(input, 'vue', vueFile);

  const stripper = input.projectFiles.typeStripper([input.configDir, input.projectRoot]);
  if (!stripper) return skipped(input, 'esbuild-not-found');

  const { h64ToString } = await xxHashWasm();
  const stripOnce = createStripOnce(stripper, input.projectFiles, h64ToString);
  const limit = pLimit(STRIP_CONCURRENCY);
  const reasons = await Promise.all(
    files.map((absolutePath) =>
      limit(() => findSkipReason(absolutePath, stripOnce, input.projectFiles))
    )
  );
  // The first file in graph order names the reason, so the warning is the same on every run.
  for (const [index, reason] of reasons.entries()) {
    if (reason) return skipped(input, reason, files[index]);
  }

  const report: AppliedReport = {
    status: 'applied',
    esbuildVersion: stripper.version,
    strippedFiles: 0,
    hashedAsIs: {},
  };
  return { report, projectFiles: hashingStripped(input, stripOnce, report) };
}

function skipped(
  input: StripInput,
  reason: TypeStrippingSkipReason,
  absolutePath?: AbsolutePath
): StripResult {
  const file = absolutePath && normalizeStatsPath(absolutePath, input.projectRoot);
  input.log.warn(typeStrippingSkipped(reason, file));
  return {
    projectFiles: input.projectFiles,
    report: { status: 'skipped', reason, ...(file && { file }) },
  };
}

/**
 * Says whether a graph file makes stripping unsafe for the whole build. Every source file outside
 * `node_modules` is read for `argTypesRegex`, the JavaScript ones too, since a JavaScript preview can
 * set it for TypeScript components. Storybook's own source names it, which is why installed packages
 * are left out.
 *
 * @param absolutePath The graph file.
 * @param stripOnce How to strip it, so it is stripped once for both the check and the hash.
 * @param projectFiles How to read it.
 *
 * @returns The reason to skip stripping, or undefined when the file is safe to strip around.
 */
async function findSkipReason(
  absolutePath: AbsolutePath,
  stripOnce: StripOnce,
  projectFiles: ProjectFiles
): Promise<'argTypesRegex' | 'decorators' | undefined> {
  const isTypeScript = TYPESCRIPT_FILE.test(absolutePath);
  const isOwnSource = SOURCE_FILE.test(absolutePath) && !IN_NODE_MODULES.test(absolutePath);
  if (!isTypeScript && !isOwnSource) return undefined;

  // An unreadable file is left to `hashAll`, which names it in the error it throws.
  const code = readText(projectFiles, absolutePath);
  if (code === undefined) return undefined;

  if (isOwnSource && code.includes('argTypesRegex')) return 'argTypesRegex';
  if (isTypeScript && isDecorated(await stripOnce(absolutePath, code))) return 'decorators';
  return undefined;
}

function isDecorated(outcome: StripOutcome | undefined): boolean {
  return outcome !== undefined && 'asIs' in outcome && outcome.asIs === 'decorators';
}

/**
 * The project's files, with `hashAll` hashing TypeScript files stripped and every other file, and
 * every TypeScript file that has to be, as it is. Each hash it hands out is recorded in the report.
 *
 * @param input Where the project is and what to read it with.
 * @param stripOnce How to strip a file.
 * @param report The report to record in.
 *
 * @returns The wrapped files.
 */
function hashingStripped(
  input: StripInput,
  stripOnce: StripOnce,
  report: AppliedReport
): ProjectFiles {
  const stripped = new Set<AbsolutePath>();

  return {
    ...input.projectFiles,
    hashAll: async (absolutePaths, concurrency) => {
      const limit = pLimit(STRIP_CONCURRENCY);
      const outcomes = await Promise.all(
        absolutePaths.map((absolutePath) =>
          limit(async () =>
            TYPESCRIPT_FILE.test(absolutePath) ? stripOnce(absolutePath) : undefined
          )
        )
      );
      const hashes: Record<AbsolutePath, FileHash> = {};
      const asIs: AbsolutePath[] = [];
      // Recorded in the order asked, not the order the strips finish, so the report lists files the
      // same way on every run.
      for (const [index, absolutePath] of absolutePaths.entries()) {
        const outcome = outcomes[index];
        if (outcome && 'hash' in outcome) {
          hashes[absolutePath] = outcome.hash;
          stripped.add(absolutePath);
          continue;
        }
        if (outcome) {
          report.hashedAsIs[normalizeStatsPath(absolutePath, input.projectRoot)] = outcome.asIs;
        }
        asIs.push(absolutePath);
      }
      report.strippedFiles = stripped.size;
      return { ...(await input.projectFiles.hashAll(asIs, concurrency)), ...hashes };
    },
  };
}

function createStripOnce(
  stripper: TypeStripper,
  projectFiles: ProjectFiles,
  h64ToString: (input: string) => string
): StripOnce {
  // Promises, not outcomes, so a file asked for again while it is still being stripped waits for
  // the same strip.
  const outcomes = new Map<AbsolutePath, Promise<StripOutcome>>();
  return async (absolutePath, code) => {
    const known = outcomes.get(absolutePath);
    if (known) return known;

    const text = code ?? readText(projectFiles, absolutePath);
    if (text === undefined) return undefined;
    const outcome = stripAndHash(stripper, h64ToString, text, absolutePath);
    outcomes.set(absolutePath, outcome);
    return outcome;
  };
}

/**
 * Strips a TypeScript file and hashes what is left.
 *
 * @param stripper The project's esbuild.
 * @param h64ToString The hash function.
 * @param code The file's contents.
 * @param absolutePath The file's absolute path, which picks the TSX loader.
 *
 * @returns The hash of the stripped code, or why the file has to be hashed as it is.
 */
async function stripAndHash(
  stripper: TypeStripper,
  h64ToString: (input: string) => string,
  code: string,
  absolutePath: AbsolutePath
): Promise<StripOutcome> {
  if (code.length > MAX_STRIPPED_FILE_SIZE) return { asIs: 'too-large' };

  let stripped: string;
  try {
    stripped = await stripper.strip(code, absolutePath);
  } catch {
    return { asIs: 'parse-error' };
  }
  // esbuild lowers every decorator, legacy or standard, through a `__decorate…` helper.
  if (stripped.includes('__decorate')) return { asIs: 'decorators' };
  return { hash: h64ToString(stripped) };
}

function readText(projectFiles: ProjectFiles, absolutePath: AbsolutePath): string | undefined {
  try {
    return projectFiles.readFile(absolutePath);
  } catch {
    return undefined;
  }
}
