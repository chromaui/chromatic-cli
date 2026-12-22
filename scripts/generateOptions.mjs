#!/usr/bin/env node
// Writes node-src/options/types.generated.ts, and action.yml's inputs between its two marker
// comments, from the option rows in node-src/options/sections/.
//
//   yarn generate:options
//
// The TypeScript compiler reads each row's types, so the printed interfaces are the types the rows
// state, with an `import type` line for every name they refer to.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import prettier from 'prettier';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECTIONS = path.join(root, 'node-src/options/sections/index.ts');
const ACTION_ONLY = path.join(root, 'node-src/options/sections/actionOnly.ts');
const OUTPUT = path.join(root, 'node-src/options/types.generated.ts');
const ACTION_YML = path.join(root, 'action.yml');
const BEGIN = '  # BEGIN generated inputs\n';
const END = '  # END generated inputs\n';
const ACTION_HEADER = `  # Written by \`yarn generate:options\` from each option row's \`action\` column in
  # node-src/options/sections/ and from sections/actionOnly.ts, sorted by name. Edit those, not
  # this block; a test fails while it is stale.
`;

const HEADER = `// Generated from the option rows in node-src/options/sections/. Edit a row, then run
// \`yarn generate:options\`; a test fails while this file is stale.
//
// - Flags: every row with a flag. A flag that takes a value is a string, a repeatable one a list,
//   one with choices one of them, and any other a boolean, unless the row sets flagType.
// - Configuration: every row with a config schema, as the schema reads the config file, each key
//   optional and allowed to be undefined.
// - Options: every row with a value, as required<T>() or optional<T>() states it.
`;

const FORMAT =
  ts.TypeFormatFlags.NoTruncation |
  ts.TypeFormatFlags.UseFullyQualifiedType |
  ts.TypeFormatFlags.UseSingleQuotesForStringLiteralType;

// The longest line Prettier keeps, less a field's indent.
const WIDTH = 98;

const literal = (type) => type?.isLiteral() && type.value;
const isNotOn = (type) => !!type?.getProperty('notOn');

// A field's doc comment, on one line when it fits, else wrapped as Prettier leaves it.
function commentLines(comment) {
  if (!comment) return '';
  if (comment.length + 7 <= WIDTH) return `/** ${comment} */\n`;
  const lines = [''];
  for (const word of comment.split(' ')) {
    const line = lines.at(-1);
    if (line && line.length + word.length + 4 > WIDTH) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return `/**\n${lines.map((line) => ` * ${line}`).join('\n')}\n */\n`;
}

// Reads rows through the compiler and prints their types, collecting the names they import.
function createPrinter(checker) {
  const imports = new Map();
  const print = (type) =>
    checker
      .typeToString(type, undefined, FORMAT)
      .replaceAll(/import\("([^"]+)"\)\.(\w+)/g, (_, file, name) => {
        // TypeScript gives the file with forward slashes, but path.relative uses backslashes on Windows.
        const from = path
          .relative(path.dirname(OUTPUT), file)
          .replaceAll('\\', '/')
          .replace(/\/index$/, '');
        imports.set(from, new Set([...(imports.get(from) ?? []), name]));
        return name;
      });
  const column = (row, name) => {
    const property = row.getProperty(name);
    return property && checker.getTypeOfSymbol(property);
  };
  const importLines = () =>
    [...imports]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([from, names]) => `import type { ${[...names].sort().join(', ')} } from '${from}';`);
  return { checker, print, column, importLines };
}

// The row's field in Flags: its flagType, or what commander reads its flag as.
function flagsField({ checker, print, column }, key, row) {
  const flagType = column(row, 'flagType');
  if (flagType) return `${key}?: ${print(column(flagType, 'type'))};`;
  const flag = literal(column(row, 'flag'));
  if (!flag) return;
  const choices = column(row, 'choices');
  let type = /[<[]/.test(flag) ? 'string' : 'boolean';
  if (choices)
    type = checker
      .getTypeArguments(choices)
      .map((choice) => print(choice))
      .join(' | ');
  else if (column(row, 'repeatable')) type = 'string[]';
  return `${key}?: ${type};`;
}

const allowsUndefined = (type) =>
  (type.isUnion() ? type.types : [type]).some(({ flags }) => flags & ts.TypeFlags.Undefined);

// The row's field in Configuration: what its schema reads from the config file. Every key is
// optional and, as zod's .partial() types it, may be set to undefined.
function configurationField({ print, column }, key, row) {
  const schema = column(row, 'config');
  if (!schema || isNotOn(schema)) return;
  const output = column(schema, '_output');
  return `${key}?: ${print(output)}${allowsUndefined(output) ? '' : ' | undefined'};`;
}

// The row's field in Options: the type its value states, with its comment.
function optionsField({ checker, print, column }, key, row) {
  const value = column(row, 'value');
  if (isNotOn(value)) return;
  const optional = checker.typeToString(column(value, 'optional')) === 'true';
  const comment = commentLines(literal(column(row, 'comment')));
  return `${comment}${key}${optional ? '?' : ''}: ${print(column(value, 'type'))};`;
}

// Reads the rows and the Action-only inputs through the compiler.
function loadRows() {
  const { config } = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, root);
  const program = ts.createProgram([SECTIONS, ACTION_ONLY], { ...options, noEmit: true });
  const checker = program.getTypeChecker();
  const printer = createPrinter(checker);
  const exported = (fileName, name) => {
    const file = checker.getSymbolAtLocation(program.getSourceFile(fileName));
    return checker.getTypeOfSymbol(
      checker.getExportsOfModule(file).find((symbol) => symbol.name === name)
    );
  };
  const rows = checker
    .getTypeArguments(exported(SECTIONS, 'SECTIONS'))
    .flatMap((section) => checker.getTypeOfSymbol(section.getProperty('rows')).getProperties())
    .map((symbol) => ({ name: symbol.name, row: checker.getTypeOfSymbol(symbol) }));
  const actionOnly = exported(ACTION_ONLY, 'ACTION_ONLY_INPUTS')
    .getProperties()
    .map((symbol) => ({ name: symbol.name, input: checker.getTypeOfSymbol(symbol) }));
  return { printer, rows, actionOnly };
}

/**
 * Prints `types.generated.ts` as the rows describe it.
 *
 * @param committed The committed `types.generated.ts`, with LF or CRLF line endings.
 *
 * @returns The file's contents, formatted with the repository's Prettier config, in the committed
 * file's line endings.
 */
export async function printOptionTypes(committed = readOptionTypes()) {
  const { printer, rows } = loadRows();
  const fields = { Flags: flagsField, Configuration: configurationField, Options: optionsField };
  const lines = { Flags: [], Configuration: [], Options: [] };
  for (const { name: key, row } of rows) {
    for (const [name, field] of Object.entries(fields)) {
      const line = field(printer, key, row);
      if (line) lines[name].push(line);
    }
  }

  const interfaces = Object.entries(lines).map(
    ([name, members]) => `export interface ${name} {\n${members.join('\n')}\n}`
  );
  const text = [HEADER, printer.importLines().join('\n'), ...interfaces].join('\n\n');
  const prettierConfig = await prettier.resolveConfig(OUTPUT);
  const printed = await prettier.format(text, { ...prettierConfig, filepath: OUTPUT });
  // Git for Windows checks files out with CRLF by default, and Prettier prints LF.
  return committed.includes('\r\n') ? printed.replaceAll('\n', '\r\n') : printed;
}

// A single-quoted YAML string, which doubles any single quote inside it.
const yamlString = (text) => `'${text.replaceAll("'", "''")}'`;

/**
 * Prints `action.yml` with its inputs as the rows describe them: each row's `action` column and
 * the Action-only inputs, sorted by name. Everything outside the marker comments stays as it is.
 *
 * @param committed The committed `action.yml`, with LF or CRLF line endings.
 *
 * @returns The file's contents.
 */
export function printActionYml(committed = readActionYml()) {
  // Git for Windows checks files out with CRLF by default, so read in LF and write the file's own.
  const eol = committed.includes('\r\n') ? '\r\n' : '\n';
  const yml = committed.replaceAll('\r\n', '\n');
  const begin = yml.indexOf(BEGIN);
  const end = yml.indexOf(END);
  if (begin === -1 || end < begin) {
    throw new Error(`action.yml needs the marker comments "${BEGIN.trim()}" and "${END.trim()}"`);
  }
  const { printer, rows, actionOnly } = loadRows();
  const inputs = [
    ...rows.map(({ name, row }) => ({ name, input: printer.column(row, 'action') })),
    ...actionOnly,
  ].filter(({ input }) => input && !isNotOn(input));
  const lines = inputs
    .map(({ name, input }) => ({
      name,
      description: literal(printer.column(input, 'description')),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name, description }) =>
      [`  ${name}:`, `    description: ${yamlString(description)}`, '    required: false'].join(
        '\n'
      )
    );
  const block = `${ACTION_HEADER}${lines.join('\n')}\n`;
  return `${yml.slice(0, begin + BEGIN.length)}${block}${yml.slice(end)}`.replaceAll('\n', eol);
}

/**
 * The committed `action.yml`, to compare with what the rows print.
 *
 * @returns The contents of `action.yml`.
 */
export const readActionYml = () => readFileSync(ACTION_YML, 'utf8');

/**
 * The committed file, to compare with what the rows print.
 *
 * @returns The contents of `types.generated.ts`.
 */
export const readOptionTypes = () => readFileSync(OUTPUT, 'utf8');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // A checkout without the file, such as one that deleted it to regenerate it, gets LF.
  writeFileSync(OUTPUT, await printOptionTypes(existsSync(OUTPUT) ? readOptionTypes() : ''));
  console.log(`Wrote ${path.relative(root, OUTPUT)}`);
  writeFileSync(ACTION_YML, printActionYml());
  console.log(`Wrote the inputs in ${path.relative(root, ACTION_YML)}`);
}
