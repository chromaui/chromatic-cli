// Regenerates the webpack stats behind node-src/lib/turbosnap/v2/manifest.coverage.test.ts.
//
// Usage: node scripts/buildTurboSnapCoverageStats.mjs <dir with webpack installed>
// For example: npm install --prefix /tmp/wp webpack@5.113 && node scripts/buildTurboSnapCoverageStats.mjs /tmp/wp
//
// Each case is a small project written to a temporary directory, built with webpack in production
// mode, and saved with only the stats fields the manifest reads, re-rooted at the test's
// `/repo/packages/ui` project root.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const outputDirectory = path.resolve('node-src/lib/turbosnap/v2/__fixtures__/webpackBuilds');
const projectRoot = '/repo/packages/ui';

const tokens = `export const SIZE = 16;\nexport const theme = { color: 'red' };\n`;

const annotationProject = (annotationRequest) => ({
  'src/palette.js': `export function background() { return '#f12345'; }\n`,
  'src/annotation.js': `import { background } from './palette.js';\nexport const decorators = [(Story) => \`<div style="background:\${background()}">\${Story()}</div>\`];\n`,
  'src/Badge.js': 'export const Badge = (text) => `badge ${text}`;\n',
  'src/Button.js': `import { Badge } from './Badge.js';\nexport const Button = (label) => \`\${label} \${Badge('New')}\`;\n`,
  'src/Badge.stories.js': `import { Badge } from './Badge.js';\nexport default { title: 'Badge' };\nexport const Default = () => Badge('New');\n`,
  'src/Button.stories.js': `import { Button } from './Button.js';\nexport default { title: 'Button' };\nexport const Default = () => Button('Button');\n`,
  'storybook-stories.js': `export const importFn = (path) => import(/* webpackInclude: /\\.stories\\.js$/ */ './src/' + path);\n`,
  'storybook-config-entry.js': `import * as annotation from '${annotationRequest}';\nimport { importFn } from './storybook-stories.js';\nwindow.__sb = { annotation, importFn };\n`,
});

const cases = {
  // #1800: a story imports a `?query` copy of a module next to the module itself.
  'query-copy': {
    entry: './storybook-stories.js',
    files: {
      'src/tokens.js': tokens,
      'src/components/Button.js': `import { theme } from '../tokens';\nexport const Button = () => 'button ' + theme.color;\n`,
      'src/components/Card.js': `import { SIZE } from '../tokens';\nexport const Card = () => 'card' + SIZE;\n`,
      'src/components/index.js': `export { Button } from './Button';\nexport { Card } from './Card';\nexport { SIZE } from '../tokens';\n`,
      'src/Button.stories.js': `import { Button, Card } from './components';\nimport { Card as Unused } from './components/Card.js?dup';\nexport default { title: 'Button' };\nexport const Primary = () => Button() + Card();\n`,
      'src/Card.stories.js': `import { Card } from './components';\nexport default { title: 'Card' };\nexport const Basic = () => Card();\n`,
      'storybook-stories.js': `export const stories = [import('./src/Button.stories.js'), import('./src/Card.stories.js')];\n`,
    },
  },
  // CAP-6072: a match resource next to a dropped `?dup` copy of the same file.
  'match-resource-and-query-copy': {
    entry: './storybook-stories.js',
    files: {
      'src/tokens.js': tokens,
      'src/card.js':
        "import { SIZE } from './tokens.js';\nexport const Card = () => `card-${SIZE}`;\n",
      'src/Card.stories.js': `import './card.js?dup';\nexport default { title: 'Card' };\nexport const Basic = async () => (await import('./alias.js!=!./card.js')).Card();\n`,
      'src/Other.stories.js': `import { theme } from './tokens.js';\nexport default { title: 'Other' };\nexport const Basic = () => theme.color;\n`,
      'storybook-stories.js': `export const stories = [import('./src/Card.stories.js'), import('./src/Other.stories.js')];\n`,
    },
  },
  // A constant webpack inlines into its only story, so its module has no id of its own.
  'inlined-constant': {
    entry: './storybook-stories.js',
    concatenate: false,
    files: {
      'src/tokens.js': tokens,
      'src/Button.stories.js': `import { SIZE } from './tokens.js';\nexport default { title: 'Button' };\nexport const Basic = () => 'button' + SIZE;\n`,
      'storybook-stories.js': `export const stories = [import('./src/Button.stories.js')];\n`,
    },
  },
  // A constant webpack inlines into a preview annotation that no story imports.
  'inlined-global-constant': {
    entry: './storybook-config-entry.js',
    concatenate: false,
    files: {
      'src/palette.js': `export const COLOR = 'red';\n`,
      'src/annotation.js': `import { COLOR } from './palette.js';\nexport const decorators = [(Story) => \`<div style="background:\${COLOR}">\${Story()}</div>\`];\n`,
      'src/Button.stories.js': `export default { title: 'Button' };\nexport const Default = () => 'Button';\n`,
      'storybook-stories.js': `export const importFn = (path) => import(/* webpackInclude: /\\.stories\\.js$/ */ './src/' + path);\n`,
      'storybook-config-entry.js': `import * as annotation from './src/annotation.js';\nimport { importFn } from './storybook-stories.js';\nwindow.__sb = { annotation, importFn };\n`,
    },
  },
  // CAP-6076: a story imports a file only through a match resource.
  'match-resource-only': {
    entry: './storybook-stories.js',
    files: {
      'src/tokens.js': tokens,
      'src/card.js':
        "import { SIZE } from './tokens.js';\nexport const Card = () => `card-${SIZE}`;\n",
      'src/Alias.stories.js': `import { Card } from './alias.js!=!./card.js';\nexport default { title: 'Alias' };\nexport const Basic = () => Card();\n`,
      'src/Other.stories.js': `import { theme } from './tokens.js';\nexport default { title: 'Other' };\nexport const Basic = () => theme.color;\n`,
      'storybook-stories.js': `export const stories = [import('./src/Alias.stories.js'), import('./src/Other.stories.js')];\n`,
    },
  },
  // CAP-6075: a preview annotation loaded through a match resource whose alias file doesn't exist.
  'annotation-match-resource': {
    entry: './storybook-config-entry.js',
    files: annotationProject('./src/annotation-alias.js!=!./src/annotation.js'),
  },
  'annotation-match-resource-unconcatenated': {
    entry: './storybook-config-entry.js',
    concatenate: false,
    files: annotationProject('./src/annotation-alias.js!=!./src/annotation.js'),
  },
  // CAP-6100: alias names spelled like a require-context descriptor.
  'annotation-alias-like-rspack-context': {
    entry: './storybook-config-entry.js',
    files: annotationProject('./src/pipe|lazy|/missing.js!=!./src/annotation.js'),
  },
  'annotation-alias-like-webpack-context': {
    entry: './storybook-config-entry.js',
    files: annotationProject('./src/missing lazy file chunkName: alias.js!=!./src/annotation.js'),
  },
};

const webpackDirectory = process.argv[2];
if (!webpackDirectory) {
  throw new Error('Pass the directory webpack is installed in.');
}
const webpack = createRequire(path.join(path.resolve(webpackDirectory), 'package.json'))('webpack');

const reroot = (directory, name) => name && name.split(directory).join(projectRoot);

const pick = (directory) => (module) => ({
  id: module.id,
  name: module.name,
  nameForCondition: reroot(directory, module.nameForCondition),
  modules: module.modules?.map((inner) => ({
    name: inner.name,
    nameForCondition: reroot(directory, inner.nameForCondition),
  })),
  reasons: module.reasons?.map((reason) => ({
    moduleName: reason.moduleName,
    active: reason.active,
  })),
});

const build = (name, { entry, files, concatenate = true }) =>
  new Promise((resolve, reject) => {
    const directory = mkdtempSync(path.join(tmpdir(), `turbosnap-${name}-`));
    for (const [file, content] of Object.entries({
      'package.json': '{"sideEffects":false}\n',
      ...files,
    })) {
      mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
      writeFileSync(path.join(directory, file), content);
    }
    const config = {
      mode: 'production',
      context: directory,
      entry,
      optimization: { concatenateModules: concatenate },
      output: { path: path.join(directory, 'dist') },
    };
    webpack(config, (error, stats) => {
      if (error) return reject(error);
      const json = stats.toJson({
        all: false,
        modules: true,
        reasons: true,
        ids: true,
        nestedModules: true,
        orphanModules: true,
        errors: true,
      });
      rmSync(directory, { recursive: true, force: true });
      if (json.errors.length > 0)
        return reject(new Error(json.errors.map((buildError) => buildError.message).join('\n')));
      const modules = json.modules.filter((module) => module.name).map(pick(directory));
      writeFileSync(
        path.join(outputDirectory, `${name}.json`),
        `${JSON.stringify({ modules }, undefined, 1)}\n`
      );
      resolve(`${name}: ${modules.length} modules, webpack ${webpack.version}`);
    });
  });

mkdirSync(outputDirectory, { recursive: true });
for (const [name, settings] of Object.entries(cases)) {
  console.log(await build(name, settings));
}
