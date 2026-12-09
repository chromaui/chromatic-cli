import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './noUnboundedFanOut.mjs';

RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester({ languageOptions: { sourceType: 'module' } });
const limiter = `import pLimit from 'p-limit';\nconst limit = pLimit(2);\n`;
const unbounded = (method: string) => [{ messageId: 'unbounded', data: { method } }];

ruleTester.run('no-unbounded-fan-out', rule, {
  valid: [
    'await mapLimit(items, 2, (item) => work(item));',
    'await Promise.all([first(), second()]);',
    `${limiter}await Promise.all(items.map((item) => limit(() => work(item))));`,
    `${limiter}await Promise.allSettled(items.map((item) => { return limit(() => work(item)); }));`,
    // Plain destructuring runs nothing.
    `${limiter}await Promise.all(items.map(({ id, size: [first, ...rest] }) => limit(work, id, first, rest)));`,
    // The factory resolves where the limiter is declared, not where it's called.
    `${limiter}function run(pLimit) { return Promise.any(items.map((item) => limit(() => work(item)))); }`,
  ],
  invalid: [
    { code: 'await Promise.all(items.map((item) => work(item)));', errors: unbounded('all') },
    { code: 'await Promise.allSettled(items.map(work));', errors: unbounded('allSettled') },
    {
      // A limiter that p-limit didn't make bounds nothing, whatever it's called.
      code: `import pLimit from 'other';\nconst limit = pLimit(2);\nawait Promise.any(items.map((item) => limit(() => work(item))));`,
      errors: unbounded('any'),
    },
    {
      // A limiter made for each item limits nothing.
      code: `import pLimit from 'p-limit';\nawait Promise.all(items.map((item) => { const limit = pLimit(1); return limit(() => work(item)); }));`,
      errors: unbounded('all'),
    },
    {
      // Work started before the limiter is called runs at once.
      code: `${limiter}await Promise.all(items.map(async (item) => { await work(item); limit(() => item); }));`,
      errors: unbounded('all'),
    },
    {
      // One path that skips the limiter is enough.
      code: `${limiter}await Promise.all(items.map((item) => (item.big ? limit(() => work(item)) : work(item))));`,
      errors: unbounded('all'),
    },
    {
      code: `${limiter}await Promise.all(items.map((item) => { if (item.big) return limit(() => work(item)); return work(item); }));`,
      errors: unbounded('all'),
    },
    {
      // Falling off the end after starting work skips the limiter too.
      code: `${limiter}await Promise.all(items.map((item) => { if (item.big) return limit(() => work(item)); work(item); }));`,
      errors: unbounded('all'),
    },
    {
      // Work awaited before the limited return runs for every item at once.
      code: `${limiter}await Promise.all(items.map(async (item) => { await work(item); return limit(() => item); }));`,
      errors: unbounded('all'),
    },
    {
      // And work started before it without await.
      code: `${limiter}await Promise.all(items.map((item) => { work(item); return limit(() => item); }));`,
      errors: unbounded('all'),
    },
    {
      // So does work started by a limiter argument.
      code: `${limiter}await Promise.all(items.map((item) => limit(work, start(item))));`,
      errors: unbounded('all'),
    },
    {
      // A member argument can call something before the limit.
      code: `${limiter}await Promise.all(items.map((item) => limit(work, start(item).id)));`,
      errors: unbounded('all'),
    },
    {
      // So can a parameter default.
      code: `${limiter}await Promise.all(items.map(({ id = start() } = {}) => limit(work, id)));`,
      errors: unbounded('all'),
    },
    {
      code: `${limiter}await Promise.all(items.map(([first, ...[second = start()]]) => limit(work, first, second)));`,
      errors: unbounded('all'),
    },
    {
      code: `${limiter}await Promise.all(items.map(({ nested: { id = start() } }) => limit(work, id)));`,
      errors: unbounded('all'),
    },
    {
      // And a computed key in destructuring.
      code: `${limiter}await Promise.all(items.map(({ [start()]: id }) => limit(work, id)));`,
      errors: unbounded('all'),
    },
    {
      // Only the one shape is accepted, even when every branch is limited.
      code: `${limiter}await Promise.all(items.map((item) => { if (item.big) { return limit(() => big(item)); } else { return limit(() => work(item)); } }));`,
      errors: unbounded('all'),
    },
    {
      // A limit on the inner list doesn't bound the outer one.
      code: `${limiter}await Promise.all(groups.map((group) => Promise.all(group.map((item) => limit(() => work(item))))));`,
      errors: [{ ...unbounded('all')[0], line: 3, column: 7 }],
    },
  ],
});
