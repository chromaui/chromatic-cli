#!/usr/bin/env node
// Counts the files and tokens an agent reads for each change type listed in scripts/fanout.json.
//
//   node scripts/fanout.mjs                   this checkout, as it is
//   node scripts/fanout.mjs --base <ref>      <ref> next to this checkout, each with its own lists
//   node scripts/fanout.mjs --files           also list every file's tokens
//
// Tokens are characters divided by 4, the estimate earlier baselines used, so the numbers compare.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LISTS = 'scripts/fanout.json';

function usage(message) {
  console.error(`${message}\nusage: node scripts/fanout.mjs [--base <ref>] [--files]`);
  process.exit(2);
}

// read(file) returns the file's contents at the ref, or in the checkout when ref is undefined, and
// undefined when the file isn't there.
function reader(reference) {
  if (!reference) {
    return (file) =>
      existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), 'utf8') : undefined;
  }
  return (file) => {
    try {
      return execFileSync('git', ['show', `${reference}:${file}`], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      return;
    }
  };
}

function kind(file) {
  if (/\.test\.[cm]?[jt]sx?$/.test(file)) return 'test';
  if (file.endsWith('.md')) return 'guidance';
  return 'core';
}

function measure(label, read, fallbackLists) {
  let lists = read(LISTS);
  // A ref from before this script, such as main before it merged, is measured with this checkout's lists.
  if (lists === undefined && fallbackLists !== undefined) {
    console.error(`${label} has no ${LISTS}; measuring it with this checkout's lists`);
    lists = fallbackLists;
  }
  if (lists === undefined) throw new Error(`${label} has no ${LISTS}`);
  const { changeTypes } = JSON.parse(lists);
  const missing = [];
  const result = Object.entries(changeTypes).map(([name, { task, files }]) => {
    const counts = { core: 0, test: 0, guidance: 0 };
    const perFile = files.map((file) => {
      const content = read(file);
      if (content === undefined) missing.push(`${name}: ${file}`);
      counts[kind(file)] += 1;
      return { file, tokens: Math.round((content ?? '').length / 4) };
    });
    const tokens = perFile.reduce((sum, { tokens }) => sum + tokens, 0);
    return { name, task, counts, perFile, tokens };
  });
  if (missing.length > 0) {
    throw new Error(
      `${label}: ${LISTS} lists files that don't exist. Update the list in the PR that moved them:\n  ${missing.join('\n  ')}`
    );
  }
  return result;
}

const k = (tokens) => `${(tokens / 1000).toFixed(1)}k`;
const files = ({ counts }) =>
  `${counts.core + counts.test + counts.guidance} (${counts.core} core, ${counts.test} test, ${counts.guidance} guidance)`;

function table(head, base) {
  if (!base) {
    return [
      '| Change type | Files | Tokens |',
      '| --- | --- | --- |',
      ...head.map((type) => `| \`${type.name}\` | ${files(type)} | ${k(type.tokens)} |`),
    ];
  }
  const byName = new Map(base.map((type) => [type.name, type]));
  return [
    '| Change type | Files, base | Files, this checkout | Tokens, base | Tokens, this checkout | Change |',
    '| --- | --- | --- | --- | --- | --- |',
    ...head.map((type) => {
      const before = byName.get(type.name);
      if (!before) return `| \`${type.name}\` | (new) | ${files(type)} | | ${k(type.tokens)} | |`;
      const delta = type.tokens - before.tokens;
      return `| \`${type.name}\` | ${files(before)} | ${files(type)} | ${k(before.tokens)} | ${k(type.tokens)} | ${delta > 0 ? '+' : ''}${k(delta)} |`;
    }),
    ...base
      .filter(({ name }) => !head.some((type) => type.name === name))
      .map((type) => `| \`${type.name}\` | ${files(type)} | (removed) | ${k(type.tokens)} | | |`),
  ];
}

function fileList(label, types) {
  const lines = ['', `Files read, ${label}:`];
  for (const type of types) {
    lines.push('', `\`${type.name}\`: ${type.task}`);
    for (const { file, tokens } of type.perFile)
      lines.push(`- ${k(tokens)} \`${file}\` (${kind(file)})`);
  }
  return lines;
}

const args = process.argv.slice(2);
let baseReference;
let showFiles = false;
while (args.length > 0) {
  const argument = args.shift();
  if (argument === '--base') {
    baseReference = args.shift();
    if (!baseReference) usage('--base needs a git ref');
  } else if (argument === '--files') showFiles = true;
  else usage(`unknown argument ${argument}`);
}
// Checked first, so a mistyped ref isn't measured as a ref from before this script.
if (baseReference) {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `${baseReference}^{commit}`], {
      cwd: root,
      stdio: 'ignore',
    });
  } catch {
    usage(`--base ${baseReference} is not a commit in this repository`);
  }
}

try {
  const head = measure('this checkout', reader());
  const base = baseReference
    ? measure(baseReference, reader(baseReference), reader()(LISTS))
    : undefined;
  const lines = table(head, base);
  if (showFiles) {
    if (base) lines.push(...fileList(baseReference, base));
    lines.push(...fileList('this checkout', head));
  }
  console.log(lines.join('\n'));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
