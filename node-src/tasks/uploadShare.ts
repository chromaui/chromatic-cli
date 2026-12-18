import { contentType as getContentType } from 'mime-types';
import path from 'path';

import { uploadFiles } from '../lib/uploadFiles';
import { throttle } from '../lib/utilities';
import { clackProgressBarRenderer } from '../renderer/engine/clack/progressRenderer';
import { step } from '../renderer/steps';
import { Context, Deps, TaskResult } from '../types';
import { initial, starting, success } from '../ui/tasks/uploadShare';

type UploadShareInput = Pick<Context, 'fileInfo' | 'sourceDir' | 'share'>;

/**
 * Upload Storybook files to the reserved share target. Non-`index.html` files are uploaded first in
 * parallel, then `index.html` is uploaded last so the CDN only serves the share URL once all
 * supporting assets are in place. Progress is reported across both phases without rewinding.
 *
 * @param deps Narrow set of cross-cutting dependencies the task needs.
 * @param input Per-run input extracted from Context at the seam.
 *
 * @returns A TaskResult that continues the pipeline once every file is uploaded.
 */
async function uploadShareProject(deps: Deps, input: UploadShareInput): Promise<TaskResult<void>> {
  const { paths = [], lengths = [] } = input.fileInfo ?? {};

  if (!input.share) {
    throw new Error('Missing share context');
  }

  if (!paths.includes('index.html')) {
    throw new Error('Missing index.html — cannot publish without an entry point');
  }

  const { formAction, formFields, keyPrefix } = input.share.target;

  const lengthsByPath = new Map(
    lengths.map(({ knownAs, contentLength }) => [knownAs, contentLength])
  );

  const toTarget = (filePath: string) => {
    const contentType = getContentType(path.extname(filePath)) || 'application/octet-stream';
    return {
      filePath,
      formAction,
      formFields: {
        ...formFields,
        key: `${keyPrefix}/${filePath}`,
        'Content-Type': contentType,
      },
      contentType,
      fileKey: '',
      targetPath: filePath,
      localPath: path.join(input.sourceDir, filePath),
      contentLength: lengthsByPath.get(filePath) ?? 0,
    };
  };

  type Target = ReturnType<typeof toTarget>;
  const nonIndexTargets: Target[] = [];
  let indexTarget: Target | undefined;
  let totalBytes = 0;

  for (const filePath of paths) {
    const target = toTarget(filePath);
    totalBytes += target.contentLength;

    if (filePath === 'index.html') {
      indexTarget = target;
    } else {
      nonIndexTargets.push(target);
    }
  }

  // Since we're doing multi-phase uploads, track the highest progress reached in the current phase.
  // The lower-level uploader rewinds progress when a file retries, but the share progress should
  // not rewind.
  let completedPhaseBytes = 0;
  let phaseProgress = 0;
  let reportedProgress = -1;

  // Throttle the onProgress callback so we don't spam it with multiple tiny file uploads
  const onProgress = throttle((progress: number) => {
    phaseProgress = Math.max(phaseProgress, progress);
    const totalProgress = completedPhaseBytes + phaseProgress;

    if (totalProgress === reportedProgress) {
      return;
    }

    reportedProgress = totalProgress;

    deps.report({ progress: { progress: totalProgress, total: totalBytes, unit: 'bytes' } });
  }, deps.env.CHROMATIC_SHARE_PROGRESS_INTERVAL);

  // Upload all non-index.html files in parallel, then index.html last
  await uploadFiles(deps, nonIndexTargets, onProgress);
  completedPhaseBytes += phaseProgress;
  phaseProgress = 0;
  if (indexTarget) {
    await uploadFiles(deps, [indexTarget], onProgress);
  }

  return { kind: 'continue', output: undefined };
}

const extractUploadShareInput = (ctx: Context): UploadShareInput => ({
  fileInfo: ctx.fileInfo,
  sourceDir: ctx.sourceDir,
  share: ctx.share,
});

export const uploadShareStep = step({
  name: 'share',
  title: (ctx) => initial(ctx).title,
  renderer: clackProgressBarRenderer,
  transitions: { pending: starting, success },
  extractInput: extractUploadShareInput,
  run: uploadShareProject,
});
