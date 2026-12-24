import path from 'node:path';

import type { DoctorInput } from '../doctorInput';

/** Doctor's input for a Storybook in `cwd`, with its stats file in `statsDirectory`. */
export function inputFor(cwd: string, statsDirectory?: string) {
  return {
    cwd,
    gitRoot: cwd,
    options: { storybookBuildDir: statsDirectory },
    sources: {},
    storybookConfigDirectory: path.join(cwd, '.storybook'),
  } as DoctorInput;
}
