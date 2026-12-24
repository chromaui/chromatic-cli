import reportBuilder from 'junit-report-builder';
import path from 'path';
import { fileURLToPath } from 'url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import TestLogger from '../lib/testLogger';
import { runSteps } from '../renderer/steps';
import { reportStep } from './report';

const generateReport = (ctx: any) => runSteps(ctx, [reportStep]);

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const log = new TestLogger();
const mockTests = [
  {
    status: 'ACCEPTED',
    result: '',
    spec: { name: '', component: { name: '' } },
    parameters: { viewportIsDefault: true, viewport: 1080 },
    mode: { name: 'Beast Mode' },
  },
  {
    status: 'PENDING',
    result: '',
    spec: { name: '', component: { name: '' } },
    parameters: { viewportIsDefault: true, viewport: 1080 },
    mode: { name: 'Beast Mode' },
  },
  {
    status: 'DENIED',
    result: '',
    spec: { name: '', component: { name: '' } },
    parameters: { viewportIsDefault: false, viewport: 1080 },
    mode: { name: 'Beast Mode' },
  },
  {
    status: 'BROKEN',
    result: '',
    spec: { name: '', component: { name: '' } },
    parameters: { viewportIsDefault: true, viewport: 1080 },
    mode: { name: null },
  },
  {
    status: 'FAILED',
    result: '',
    spec: { name: '', component: { name: '' } },
    parameters: { viewportIsDefault: false, viewport: 1080 },
    mode: { name: null },
  },
];

// One page of the report query's answer, holding `count` tests named after the page.
const page = (index: number, count: number) => ({
  app: {
    build: {
      number: 1,
      status: 'PASSED',
      createdAt: 0,
      completedAt: 0,
      tests: Array.from({ length: count }, (_, test) => ({
        ...mockTests[0],
        spec: { name: `page${index}-test${test}`, component: { name: '' } },
      })),
    },
  },
});

vi.spyOn(reportBuilder, 'writeTo').mockImplementation(vi.fn());

describe('generateReport', () => {
  const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
  const build = {
    app: { repository: { provider: 'github' } },
    number: 1,
    reportToken: 'report-token',
  };
  beforeEach(() => {
    vi.resetAllMocks();
    client.runQuery.mockReturnValue({
      app: {
        build: {
          number: 1,
          status: 'PASSED',
          createdAt: 0,
          completedAt: 0,
          webUrl: 'https://google.com',
          storybookUrl: 'https://storybook.js.org',
          tests: mockTests,
        },
      },
    });
  });
  it('sucessfully generates report when passed a string', async () => {
    const ctx = {
      client,
      log,
      options: {
        junitReport: 'tests-file.xml',
      },
      build,
    } as any;
    await generateReport(ctx);
    const reportPath = path.join(__dirname, '../../tests-file.xml');
    expect(reportBuilder.writeTo).toHaveBeenCalledWith(reportPath);
    expect(ctx.reportPath).toBe(reportPath);
  });

  it('sucessfully generates report when passed a boolean equal to true', async () => {
    const ctx = {
      client,
      log,
      options: {
        junitReport: true,
      },
      build,
    } as any;
    await generateReport(ctx);
    expect(reportBuilder.writeTo).toHaveBeenCalledWith(
      path.join(__dirname, '../../chromatic-build-1.xml')
    );
  });

  it('queries the next page of tests while a page comes back full', async () => {
    client.runQuery
      .mockReturnValueOnce(page(0, 1000))
      .mockReturnValueOnce(page(1, 1000))
      .mockReturnValueOnce(page(2, 2));
    const ctx = { client, log, options: { junitReport: 'tests-file.xml' }, build } as any;

    await generateReport(ctx);

    expect(client.runQuery.mock.calls.map(([, variables]) => variables)).toEqual([
      { buildNumber: 1, skip: 0, limit: 1000 },
      { buildNumber: 1, skip: 1000, limit: 1000 },
      { buildNumber: 1, skip: 2000, limit: 1000 },
    ]);
    expect(ctx.reportPath).toBe(path.join(__dirname, '../../tests-file.xml'));
    const xml = reportBuilder.build();
    const casesFromPage = (index: number) => xml.split(`name="page${index}-test`).length - 1;
    expect([0, 1, 2].map((index) => casesFromPage(index))).toEqual([1000, 1000, 2]);
  });
});
