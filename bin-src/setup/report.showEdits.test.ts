import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import * as clack from '@clack/prompts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { showEdits } from './report';

vi.mock('@clack/prompts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@clack/prompts')>();
  return { ...original, note: vi.fn() };
});

let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

describe('showEdits', () => {
  it('names the files without a diff unless someone can answer, so no value reaches a log', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const file = path.join(root, 'package.json');
    // A spelling the masking misses: a line continuation between the flag and the token.
    writeFileSync(
      file,
      JSON.stringify({ scripts: { a: 'chromatic --project-token \\\n spelled1234' } })
    );

    showEdits('Add chromatic', [{ file, content: '{"scripts":{}}\n' }], root, []);

    const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
    expect(preview).toBe('package.json');
    expect(vi.mocked(clack.note).mock.calls.at(-1)?.[1]).toBe('Add chromatic');
  });

  it('masks project tokens in package scripts', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const file = path.join(root, 'package.json');
    const scripts = {
      a: 'chromatic --project-token=legacy0token9876',
      b: 'chromatic -t chpt_a1b2c3d4e5f6',
      c: 'chromatic --project-token "legacy1double5432"',
      d: "chromatic --project-token='legacy2single7654'",
      e: 'chromatic -t=legacy3short1357',
      f: 'chromatic --projectToken=legacy4camel2468',
      g: 'chromatic --projectToken legacy5spaced8642',
      h: 'chromatic -yt legacy6grouped9753',
      i: 'chromatic -tlegacy7attached1593',
      j: 'chromatic -ytlegacy8attached7531',
      k: "chromatic '--projectToken' 'legacy9quoted1111'",
      l: 'chromatic --PROJECTTOKEN=legacy9upper2222',
      m: 'chromatic --Project-TOKEN legacy9mixed3333',
      n: "chromatic '-t' 'legacy9short4444'",
    };
    writeFileSync(file, JSON.stringify({ scripts }));

    showEdits(
      'Add chromatic',
      [{ file, content: JSON.stringify({ scripts, devDependencies: {} }) }],
      root,
      [],
      true
    );

    const preview = vi.mocked(clack.note).mock.calls[0][0];
    expect(preview).not.toContain('legacy0token9876');
    expect(preview).not.toContain('chpt_a1b2c3d4e5f6');
    expect(preview).toContain('--project-token=…9876');
    expect(preview).toContain('-t …e5f6');
    expect(preview).not.toContain('legacy1double5432');
    expect(preview).not.toContain('legacy2single7654');
    expect(preview).toContain(String.raw`--project-token \"…5432\"`);
    expect(preview).toContain("--project-token='…7654'");
    expect(preview).not.toContain('legacy3short1357');
    expect(preview).toContain('-t=…1357');
    expect(preview).toContain('--projectToken=…2468');
    expect(preview).toContain('--projectToken …8642');
    expect(preview).toContain('-yt …9753');
    expect(preview).toContain('-t…1593');
    expect(preview).toContain('-yt…7531');
    expect(preview).not.toMatch(/legacy\d/);
    for (const end of ['1111', '2222', '3333', '4444']) expect(preview).toContain(`…${end}`);
  });

  // --config-file can give a JSON config any name.
  it.each(['chromatic.config.json', '.chromaticrc'])(
    'masks project tokens that JSON spells with escapes in %s',
    (name) => {
      root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
      const file = path.join(root, name);
      // The quote in the comment isn't the start of a string.
      writeFileSync(
        file,
        String.raw`{
  "projectId": /* 27" */ "\u0063hpt_EXAMPLE0000",
  "project\u0054oken": "legacySECRET1111"
}
`
      );

      showEdits(
        'Set projectId',
        [{ file, content: '{\n  "projectId": "Project:0123456789abcdef01234567"\n}\n' }],
        root,
        ['chpt_EXAMPLE0000'],
        true
      );

      const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
      expect(preview).toContain('-   "projectId": /* 27" */ "…0000",');
      expect(preview).toContain(String.raw`-   "project\u0054oken": "…1111"`);
      expect(preview).not.toMatch(/EXAMPLE|SECR|\\u0063/);
    }
  );

  it('masks the password in a URL, leaving its user and host', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const config = path.join(root, 'chromatic.config.json');
    // A URL runs to the end of its shell word, spelled here as JSON: a quoted URL can hold spaces
    // and the other quote, a password an escaped quote or a quoted part, and a user ', " or @.
    const command = String.raw`HTTPS_PROXY=HTTP://fakeuser:fakepass0000@localhost:9 HTTP_PROXY=https://me:p@ss:w0rd@proxy.example.com:8080 NPM=http:\/\/esc:escaped1111@h A=\"http://o'neil:apostrophe1@h\" B='http://u:quote2\"tail@h' C=\"http://u:space3 tail@h\" D=http://first@last:atuser4@h E=http://u:literal5\\\"tail@h F=\"\"http://u:adjacent6\"tail@h\" G=http://u\"name:quoteuser7@h build P=http://localhost:4873`;
    const line = `"buildCommand":"${command}","registry":"http://localhost:4873/@scope/pkg","email":"a@b.example","url":"http://localhost:4873","outputDir":"a@b.example","schema":"https://u:spaced value10@h/s.json","numeric":"https://u:123 numeric13@h/s.json","atuser":"https://me@corp:spaced user15@h/s.json","quoted":"P=\\"http://u:quoted12@localhost:9\\" build --label owner@x.org","assignment":"env \\"P=http://u:quotedenv14@localhost:9\\" build --label owner@x.org","fragment":"http://localhost:4873#mail@x.org"`;
    writeFileSync(config, `{"onlyChanged":"true,",${line}} // http://u:comment9@h\n`);
    const environment = path.join(root, '.env');
    const proxy = 'HTTPS_PROXY=socks5://envuser:envpass2222@proxy:1080 # http://u:envquote8"tail@h';
    const spaced = '# HTTPS_PROXY=https://u:spaced env11@proxy:8080 me@x.org';
    // A password with whitespace stays on its line, so a URL with a port doesn't reach the next.
    const registry = 'REGISTRY=http://localhost:4873';
    const owner = 'OWNER=alice@example.com';
    writeFileSync(environment, `${proxy}\n${spaced}\n${registry}\n${owner}\n`);

    showEdits(
      'Fix',
      [
        { file: config, content: `{"onlyChanged":true,${line}} // http://u:comment9@h\n` },
        { file: environment, content: `${proxy},\n${spaced},\n${registry},\n${owner},\n` },
      ],
      root,
      [],
      true
    );

    const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
    expect(preview).not.toMatch(
      /fakepass|ss:w0rd|escaped|envpass|apostrophe1|quote2|space3|atuser4|literal5|adjacent6|quoteuser7|envquote8|comment9|spaced|quoted12|numeric13|quotedenv14|user15/
    );
    expect(preview).toContain('HTTPS_PROXY=HTTP://fakeuser:…@localhost:9 ');
    expect(preview).toContain('HTTP_PROXY=https://me:…@proxy.example.com:8080 ');
    // JSON's escapes are read, so the string shows decoded.
    expect(preview).toContain('NPM=http://esc:…@h A=');
    expect(preview).toContain('+ HTTPS_PROXY=socks5://envuser:…@proxy:1080 # http://u:…@h,');
    expect(preview).toContain('} // http://u:…@h');
    // Outside a shell command, a password can hold whitespace.
    expect(preview).toContain('"schema":"https://u:…@h/s.json"');
    expect(preview).toContain('"numeric":"https://u:…@h/s.json"');
    expect(preview).toContain('"atuser":"https://me@corp:…@h/s.json"');
    // A quoted URL ends at its closing quote, wherever the quote opened, so the text after it stays.
    expect(preview).toContain(
      String.raw`"quoted":"P=\"http://u:…@localhost:9\" build --label owner@x.org"`
    );
    expect(preview).toContain(
      String.raw`"assignment":"env \"P=http://u:…@localhost:9\" build --label owner@x.org"`
    );
    expect(preview).toContain('+ # HTTPS_PROXY=https://u:…@proxy:8080 me@x.org,');
    expect(preview).toContain('+ REGISTRY=http://localhost:4873,\n');
    expect(preview).toContain('+ OWNER=alice@example.com,');
    expect(preview).toContain(
      String.raw`A=\"http://o'neil:…@h\" B='http://u:…@h' C=\"http://u:…@h\" D=http://first@last:…@h E=http://u:…@h F=\"\"http://u:…@h\" G=http://u\"name:…@h build`
    );
    // Not a password: a port before the end of a string or a path with an @, then an @ in a later one.
    expect(preview).toContain(
      'P=http://localhost:4873","registry":"http://localhost:4873/@scope/pkg","email":"a@b.example","url":"http://localhost:4873","outputDir":"a@b.example"'
    );
    // Nor a fragment with an @ in it.
    expect(preview).toContain('"fragment":"http://localhost:4873#mail@x.org"');
  });

  it('shows an added line in place: its parent key, the line before it and the closing brace', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const file = path.join(root, 'package.json');
    writeFileSync(
      file,
      '{\n  "scripts": {\n    "build": "vite build",\n    "test": "vitest"\n  }\n}\n'
    );
    const content =
      '{\n  "scripts": {\n    "build": "vite build",\n    "test": "vitest",\n    "chromatic": "chromatic"\n  }\n}\n';

    showEdits('Add a script', [{ file, content }], root, [], true);

    const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
    expect(preview).toBe(
      [
        'package.json',
        '    "scripts": {',
        '      ...',
        '      "test": ...,',
        '+     "chromatic": "chromatic"',
        '    }',
      ].join('\n')
    );
  });

  it('shows no line with a value as context, and a comma outside JSON as a change', () => {
    root = mkdtempSync(path.join(tmpdir(), 'chromatic-edits-'));
    const config = path.join(root, 'chromatic.config.jsonc');
    writeFileSync(
      config,
      '{\n  "buildCommand": "KEY=secret9876 build", "untraced": [\n    "a"\n  ]\n}\n'
    );
    const environment = path.join(root, '.env');
    writeFileSync(environment, 'CHROMATIC_PROJECT_TOKEN=abcd1234\n');
    // A neighbouring value shows as its key only.
    const sibling = path.join(root, 'chromatic.config.json');
    writeFileSync(
      sibling,
      '{\n  "buildCommand": "KEY=other5432 build",\n  "onlyChanged": "true"\n}\n'
    );

    showEdits(
      'Fix',
      [
        {
          file: config,
          content: '{\n  "buildCommand": "KEY=secret9876 build", "untraced": [\n    "b"\n  ]\n}\n',
        },
        { file: environment, content: 'CHROMATIC_PROJECT_TOKEN=abcd1234,\n' },
        {
          file: sibling,
          content: '{\n  "buildCommand": "KEY=other5432 build",\n  "onlyChanged": true\n}\n',
        },
      ],
      root,
      [],
      true
    );

    const preview = stripVTControlCharacters(vi.mocked(clack.note).mock.calls.at(-1)?.[0] ?? '');
    expect(preview).not.toContain('secret9876');
    expect(preview).not.toContain('other5432');
    expect(preview).toContain('  "buildCommand": ...,');
    expect(preview).toContain('- CHROMATIC_PROJECT_TOKEN=');
    expect(preview).toContain('+ CHROMATIC_PROJECT_TOKEN=');
  });
});
