import { describe, expect, it } from 'vitest';

import { Options } from '../types';
import { withBuildScriptName } from './buildScript';

const withScripts = (scripts: Record<string, string>) =>
  withBuildScriptName({ packageJson: { scripts }, packagePath: 'package.json' }, {} as Options);

describe('buildScriptName', () => {
  it('falls back to a script that runs build-storybook under another name', () => {
    const options = withScripts({ otherBuildStorybook: 'build-storybook --stats-json' });
    expect(options.buildScriptName).toBe('otherBuildStorybook');
  });

  it('names the conventional script when there is nothing to find', () => {
    expect(withScripts({ lint: 'eslint .' }).buildScriptName).toBe('build-storybook');
  });
});
