import type { Deps } from '../types';

const routerPackages = new Set([
  'react-router',
  'react-router-dom',
  'remix',
  '@tanstack/react-router',
  'expo-router',
  '@reach/router',
  'react-easy-router',
  '@remix-run/router',
  'wouter',
  'wouter-preact',
  'preact-router',
  'vue-router',
  'unplugin-vue-router',
  '@angular/router',
  '@solidjs/router',

  // metaframeworks that imply routing
  'next',
  'react-scripts',
  'gatsby',
  'nuxt',
  '@sveltejs/kit',
]);

export function getHasRouter(packageJson: Deps['packageJson']) {
  // NOTE: we just check real dependencies; if it is in dev dependencies, it may just be an example
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Context types packageJson as an object, but a package.json holding null reaches here with --storybook-build-dir
  return Object.keys(packageJson?.dependencies ?? {}).some((depName) =>
    routerPackages.has(depName)
  );
}
