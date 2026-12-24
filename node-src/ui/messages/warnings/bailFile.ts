import chalk from 'chalk';
import { dedent } from 'ts-dedent';

import { isPackageManifestFile } from '../../../lib/utilities';
import { Context } from '../../../types';
import { info, warning } from '../../components/icons';
import link from '../../components/link';

const docsUrl = 'https://www.chromatic.com/docs/turbosnap#how-it-works';

export default ({ turboSnap }: { turboSnap: Context['turboSnap'] }) => {
  const { changedPackageFiles, changedStaticFiles, changedStorybookFiles } =
    turboSnap?.bailReason || {};
  const changedFiles = changedPackageFiles || changedStorybookFiles || changedStaticFiles;
  const [firstFile, ...files] = changedFiles || [];

  const type = changedFileType({ changedPackageFiles, changedStorybookFiles, changedFiles });
  const siblings = moduleSiblings(files);
  const trace = importChain(turboSnap?.bailPath, firstFile);

  return dedent(chalk`
    ${warning} {bold TurboSnap disabled due to file change}
    Found a ${type} change in {bold ${firstFile}}${siblings}${trace}
    A full build is required because this file cannot be linked to any specific stories.
    ${info} Read more at ${link(docsUrl)}
  `);
};

// A Storybook config change outranks package manifests, which read as a dependency change.
function changedFileType({
  changedPackageFiles,
  changedStorybookFiles,
  changedFiles,
}: {
  changedPackageFiles?: string[];
  changedStorybookFiles?: string[];
  changedFiles?: string[];
}) {
  if (changedStorybookFiles) return 'Storybook config';
  if (changedFiles?.every((changedFile) => isPackageManifestFile(changedFile))) return 'dependency';
  return changedPackageFiles ? 'package file' : 'static file';
}

function moduleSiblings(files: string[]) {
  if (files.length === 1) return chalk` or its module sibling {bold ${files[0]}}`;
  if (files.length > 1)
    return chalk` or one of its ${files.length} module siblings:\n{dim →} ${files
      .map((f) => chalk.bold(f))
      .join(chalk`\n{dim →} `)}`;
  return '';
}

// When the changed file isn't the bailed file itself but something it imports (directly or
// indirectly), show the import chain so it's obvious which file in the `git diff` led here.
function importChain(bailPath: string[] | undefined, firstFile: string | undefined) {
  if (bailPath && bailPath.length > 1) {
    const [origin] = bailPath;
    const chain = bailPath.map((f) => chalk`{dim →} {bold ${f}}`).join('\n');
    return chalk`\nThis was triggered by a change to {bold ${origin}}, which is imported by {bold ${firstFile}}:\n${chain}`;
  }
  return '';
}
