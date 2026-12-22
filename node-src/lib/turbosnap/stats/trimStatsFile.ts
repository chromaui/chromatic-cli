import { outputFile } from 'fs-extra';

import { readStatsFile } from './readStatsFile';

const dedupe = <T>(array: T[]) => [...new Set(array)];
const isUserCode = ({ name, moduleName = name }: { name?: string; moduleName?: string | null }) =>
  moduleName &&
  !moduleName.startsWith('(webpack)') &&
  !/(node_modules|webpack\/runtime)\//.test(moduleName);

/**
 * Trim a `preview-stats.json` file down to the bare minimum, so that it can be used to trace
 * dependent story files while being (somewhat) human readable. It outputs a new file alongside the
 * original stats file, with `.trimmed.json` as file extension.
 *
 * @param statsFile The stats file location.
 *
 * @returns The file path to the trimmed stats file.
 */
export async function trimStatsFile(statsFile: string) {
  const stats = await readStatsFile(statsFile);
  const trimmedModules = stats.modules
    .filter((module) => isUserCode(module))
    .map(({ id, name, modules, reasons }) => {
      const trimmedReasons = dedupe(
        reasons?.filter((reason) => isUserCode(reason)).map((r) => r.moduleName) || []
      )
        .filter((n) => n !== name)
        .map((moduleName) => ({ moduleName }));
      return {
        id,
        name,
        modules: modules && modules.map((m) => ({ name: m.name })),
        reasons: trimmedReasons,
      };
    })
    .filter(Boolean);

  const targetFile = statsFile.replace(/(\.json)?$/, '.trimmed.json');
  await outputFile(
    targetFile,
    JSON.stringify({ modules: trimmedModules }, undefined, 2)
      .replaceAll(/{\n {10}/g, '{ ')
      .replaceAll(/\n {8}}/g, ' }')
  );

  console.log(`Wrote ${targetFile}`);
  return targetFile;
}
