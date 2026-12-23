import { getFileHashes } from '../../lib/getFileHashes';
import { Context, Deps } from '../../types';
import { hashing } from '../../ui/tasks/prepare';

type CalculateFileHashesDeps = Pick<Deps, 'log' | 'options' | 'env' | 'report'>;

export interface CalculateFileHashesInput {
  fileInfo: NonNullable<Context['fileInfo']>;
  sourceDir: string;
}

export interface CalculateFileHashesOutput {
  hashes?: NonNullable<Context['fileInfo']>['hashes'];
}

/**
 * Hash the files to upload, so the index can skip files it already has. Returns no hashes with
 * `--no-file-hashing`, or when hashing fails, which only warns.
 */
export async function calculateFileHashes(
  deps: CalculateFileHashesDeps,
  input: CalculateFileHashesInput
): Promise<CalculateFileHashesOutput> {
  if (!deps.options.fileHashing) return {};
  deps.report(hashing({ options: deps.options }));

  try {
    const start = Date.now();
    const hashes = await getFileHashes({
      files: input.fileInfo.paths,
      directory: input.sourceDir,
      concurrency: deps.env.CHROMATIC_HASH_CONCURRENCY,
    });
    deps.log.debug(`Calculated file hashes in ${Date.now() - start}ms`);
    return { hashes };
  } catch (err) {
    deps.log.warn('Failed to calculate file hashes');
    deps.log.debug(err);
    return {};
  }
}
