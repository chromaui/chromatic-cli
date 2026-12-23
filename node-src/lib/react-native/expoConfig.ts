import { IOSConfig } from '@expo/config-plugins';
import { ExpoConfig } from '@expo/config-types';
import { execa } from 'execa';

/** Read the Expo config by running `npx expo config --json`. */
export async function readExpoConfig(): Promise<ExpoConfig> {
  try {
    const result = await execa('npx', ['expo', 'config', '--json']);
    return JSON.parse(result.stdout) as ExpoConfig;
  } catch {
    throw new Error(
      'Failed to read Expo config. Ensure Expo is installed and you are in an Expo project directory.'
    );
  }
}

// Expo's own name sanitizer, so the xcodebuild workspace and scheme names match what
// `expo prebuild` generates.
export const sanitizedName = (name: string) => {
  return IOSConfig.XcodeUtils.sanitizedName(name);
};

export type { ExpoConfig } from '@expo/config-types';
