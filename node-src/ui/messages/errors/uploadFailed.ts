import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { FileDesc, TargetInfo } from '../../../types';
import { error as icon } from '../../components/icons';

/**
 * Generate a failure message for a file that failed to upload.
 *
 * @param file Information about the file that failed to upload.
 * @param file.target Path information for the file.
 * @param file.cause The error the upload failed with, if any.
 * @param debug Enable debug output.
 *
 * @returns A message about a file that failed to upload.
 */
export function uploadFailed(
  { target, cause }: { target: FileDesc & TargetInfo; cause?: unknown },
  debug = false
) {
  let diagnosis =
    encode(target.targetPath) === target.targetPath
      ? 'The file may have been modified during the upload process.'
      : 'It seems the file path may contain illegal characters.';
  // When storage never answered (such as a refused connection or a timeout), the upload's own
  // error says what went wrong better than a guess about the file.
  if (cause instanceof Error && !('response' in cause)) {
    diagnosis = cause.message.charAt(0).toUpperCase() + cause.message.slice(1);
  }
  const message = dedent(chalk`
    ${icon} Failed to upload {bold ${target.localPath}}
    ${diagnosis}
    ${debug ? '' : chalk`Enable the {bold debug} option to get more information.`}
  `);
  return debug ? message + JSON.stringify(target, undefined, 2) : message;
}

function encode(path: string) {
  return path
    .split('/')
    .map((component) => encodeURIComponent(component))
    .join('/');
}
