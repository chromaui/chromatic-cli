import retry from 'async-retry';
import { filesize } from 'filesize';
import { FormData } from 'formdata-node';
import pLimit from 'p-limit';

import { Context, FileDesc, TargetInfo } from '../types';
import { FileReaderBlob } from './fileReaderBlob';

/**
 * Upload Storybook build files to Chromatic.
 *
 * @param ctx The logger, HTTP client, environment, and options (for the abort signal).
 * @param targets The list of files to upload.
 * @param onProgress A callback to report progress on the upload.
 
 * @returns A promise that resolves when all files are uploaded.
 */
export async function uploadFiles(
  ctx: Pick<Context, 'log' | 'http' | 'env' | 'options'>,
  targets: (FileDesc & TargetInfo)[],
  onProgress?: (progress: number) => void
) {
  const { experimental_abortSignal: signal } = ctx.options;
  const limitConcurrency = pLimit(10);
  let totalProgress = 0;

  await Promise.all(
    targets.map(({ contentLength, filePath, formAction, formFields, localPath }) => {
      let fileProgress = 0; // The bytes uploaded for this particular file

      ctx.log.debug(`Uploading ${filePath} (${filesize(contentLength)}) to ${formAction}`);

      return limitConcurrency(() =>
        retry(
          async (bail) => {
            if (signal?.aborted) {
              return bail(signal.reason || new Error('Aborted'));
            }

            const blob = new FileReaderBlob(localPath, contentLength, (delta) => {
              fileProgress += delta;
              totalProgress += delta;
              onProgress?.(totalProgress);
            });

            const formData = new FormData();
            for (const [k, v] of Object.entries(formFields)) {
              formData.append(k, v);
            }
            formData.append('file', blob);

            try {
              await ctx.http.fetch(
                formAction,
                // @ts-expect-error -  TS is not correctly resolving FormData in the types, but it is supported.
                { body: formData, method: 'POST', signal },
                { retries: 0 } // already retrying the whole operation
              );
              ctx.log.debug(`Uploaded ${filePath} (${filesize(contentLength)})`);
            } catch (err) {
              // Callers find the failed file by the message, so the original error goes in `cause`.
              throw new Error(localPath, { cause: err });
            }
          },
          {
            retries: ctx.env.CHROMATIC_RETRIES,
            onRetry: (err: Error) => {
              totalProgress -= fileProgress;
              fileProgress = 0;
              // Log the fetch error, since the wrapping error only names the file.
              const { name, code, message } = (err.cause ?? err) as NodeJS.ErrnoException;
              ctx.log.debug(`Retrying upload for ${localPath}`, { name, code, message });
              onProgress?.(totalProgress);
            },
          }
        )
      );
    })
  );
}
