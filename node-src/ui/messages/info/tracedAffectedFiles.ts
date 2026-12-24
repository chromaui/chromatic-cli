import chalk from 'chalk';
import pluralize from 'pluralize';

import { groupUntracedFilesByGlob } from '../../../lib/utilities';
import { Context, Module, TurboSnap } from '../../../types';
import { info } from '../../components/icons';
import { testType } from '../../tasks/utilities';

const printFilePath = (filepath: string, basedir: string, expanded: boolean) => {
  const result =
    basedir === '.' ? filepath : filepath.replace(`${basedir}/`, chalk.dim(`${basedir}/`));
  return result
    .split('/')
    .map((part, index, parts) => {
      if (index < parts.length - 1) return part;
      const [, file, suffix = ''] = part.match(/^(.+?)( \+ \d+ modules)?$/) || [];
      return chalk.bold(file) + (expanded ? chalk.magenta(suffix) : chalk.dim(suffix));
    })
    .join('/');
};

const rootDirectoryNote = `The root directory of your project:`;
const baseDirectoryNote = `The base directory (The relative path from the root to the storybook config root):`;
const storybookDirectoryNote = `The storybook directory (The directory can either be at the root or in a sub-directory):`;
const traceSuggestions = `If you are having trouble with tracing, please check the following:\n
  1. Make sure you have the correct root path, base path, and storybook path.\n
  2. Make sure you have the correct storybook config file.\n
  3. Make sure you have the correct storybook config file path.\nYou can either set the flags storybook-base-dir or storybook-config-dir to help TurboSnap find the correct storybook config file.\n
`;

export default (
  ctx: Pick<Context, 'log' | 'options' | 'turboSnap' | 'untracedFiles'>,
  {
    changedFiles,
    affectedModules,
    modulesByName,
    normalize,
  }: {
    changedFiles: string[];
    affectedModules: Record<string, string[]>;
    // Only modules that the stats file lists have an entry.
    modulesByName: Partial<Record<string, Module>>;
    normalize: (name: string) => string;
  }
) => {
  const flag = ctx.log === (console as any) ? '--mode (-m)' : '--trace-changed';
  const basedir = ctx.options.storybookBaseDir || '.';
  const storybookConfigDirectory = ctx.options.storybookConfigDir || '.storybook';
  const expanded = ctx.options.traceChanged === 'expanded';
  const printPath = (filepath: string) => printFilePath(filepath, basedir, expanded);

  const changed = pluralize('changed files', changedFiles.length, true);
  const affected = pluralize(
    `potentially affected ${testType(ctx)} files`,
    Object.keys(affectedModules).length,
    true
  );

  const directoryDebug = expanded
    ? expandedDirectoryDebug(ctx, basedir, storybookConfigDirectory)
    : '';
  const summary = chalk`${directoryDebug}${info} Traced {bold ${changed}} to {bold ${affected}}`;

  if (ctx.options.traceChanged === 'compact') {
    return `${summary}:\n${compactAffectedFiles(affectedModules, printPath, flag)}`;
  }

  const printModules = (moduleName, indent = '') => {
    if (!expanded) return '';

    const modules = modulesByName[moduleName]?.modules;
    if (!modules) return '';

    let result = '';
    for (const module of modules) {
      result += chalk`\n${indent}  ⎸  {dim ${normalize(module.name)}}`;
    }
    return result;
  };

  const seen = new Set();
  const traces = [...(ctx.turboSnap?.tracedPaths || [])].map((p) => {
    const parts = p.split('\n');

    let results = '';
    for (const [index, part] of parts.entries()) {
      if (index === 0) {
        results = chalk`— ${printPath(part)} {cyan [changed]}${printModules(part)}`;
        continue;
      }

      let note = '';
      if (index === parts.length - 1) {
        if (seen.has(part)) note = chalk` {yellow [duplicate]}`;
        else seen.add(part);
      }

      const indent = '  '.repeat(index);
      results = chalk`${
        expanded ? `File Path: ${part}\n\nBase Directory: ${basedir}\n\n` : ''
      }${results}\n${indent}∟ ${printPath(part)}${note}${printModules(part, indent)}`;
    }

    return results + chalk`\n${'  '.repeat(parts.length)}∟ {cyan [${testType(ctx)} index]}`;
  });

  const note = chalk`\n\nSet {bold ${flag}} to {bold 'expanded'} to reveal underlying modules.`;
  return `${summary}:\n\n${traces.join('\n\n')}${expanded ? '' : note}`;
};

// The directories TurboSnap traced from, why it bailed, and the untraced files, which `expanded`
// prints above the summary.
function expandedDirectoryDebug(
  ctx: Pick<Context, 'turboSnap' | 'untracedFiles'>,
  basedir: string,
  storybookConfigDirectory: string
) {
  const bailReason = ctx.turboSnap?.bailReason
    ? `${formatBailReason(ctx.turboSnap.bailReason)}\n\n`
    : '';
  const rootPath = `${chalk.magenta(rootDirectoryNote)} ${ctx.turboSnap?.rootPath}\n\n`;
  const basePath = `${chalk.magenta(baseDirectoryNote)} ${basedir}\n\n`;
  const storybookPath = `${chalk.magenta(storybookDirectoryNote)} ${storybookConfigDirectory}\n\n`;
  const untracedNotice =
    ctx.untracedFiles && ctx.untracedFiles.length > 0
      ? `${chalk.magenta(
          `We detected some untraced files, this may affect your traced changes as 
    the untraced flag instructs TurboSnap to not trace dependencies for the files:`
        )} \n${groupUntracedFilesByGlob(ctx.untracedFiles)}\n\n\n`
      : '';
  return `${rootPath}${basePath}${storybookPath}${bailReason}${untracedNotice}${traceSuggestions}`;
}

// One line per affected file, which `compact` prints with a hint to expand.
function compactAffectedFiles(
  affectedModules: Record<string, string[]>,
  printPath: (filepath: string) => string,
  flag: string
) {
  const modules = Object.values(affectedModules);
  const affectedFiles = modules.map(([firstFile, ...otherFiles]) =>
    otherFiles.length === 0 ? firstFile : `${firstFile} + ${otherFiles.length} modules`
  );
  const listing = affectedFiles.map((f) => chalk`— ${printPath(f)}`).join('\n');
  const note = modules.some((files) => files.length > 1)
    ? chalk`\nSet {bold ${flag}} to {bold 'expanded'} to reveal underlying modules.`
    : chalk`\nSet {bold ${flag}} to reveal how these files are potentially affected.`;
  return `${listing}${note}`;
}

const formatBailReasonSection = (name: string, files: string[]) => {
  return chalk`{bold ${name}}\n` + files.map((f) => `  - ${f}`).join('\n');
};

function formatBailReason(bailReason: TurboSnap['bailReason']) {
  if (!bailReason) {
    return '';
  }

  const sections: string[] = [];

  if (bailReason.changedPackageFiles) {
    sections.push(formatBailReasonSection('Changed Package Files', bailReason.changedPackageFiles));
  }

  if (bailReason.changedStorybookFiles) {
    sections.push(
      formatBailReasonSection('Changed Storybook Files', bailReason.changedStorybookFiles)
    );
  }

  if (bailReason.changedExternalFiles) {
    sections.push(
      formatBailReasonSection('Changed External Files', bailReason.changedExternalFiles)
    );
  }

  if (bailReason.changedStaticFiles) {
    sections.push(formatBailReasonSection('Changed Static Files', bailReason.changedStaticFiles));
  }

  return sections.join('\n');
}
