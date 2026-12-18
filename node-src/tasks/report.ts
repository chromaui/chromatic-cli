import reportBuilder, { TestSuite } from 'junit-report-builder';
import path from 'path';

import { clackTaskLogRenderer } from '../renderer/engine/clack/taskLogRenderer';
import { step } from '../renderer/steps';
import { Context, Deps, TaskResult } from '../types';
import wroteReport from '../ui/messages/info/wroteReport';
import { initial, pending, success } from '../ui/tasks/report';

interface TestMode {
  name: string;
}

interface TestSpec {
  name: string;
  component: {
    name: string;
    displayName: string;
  };
}

interface TestParameters {
  viewport: number;
  viewportIsDefault: boolean;
}

interface VisualTest {
  status: string;
  result: string;
  spec: TestSpec;
  parameters: TestParameters;
  mode: TestMode;
}

const ReportQuery = `
  query ReportQuery($buildNumber: Int!, $skip: Int, $limit: Int) {
    app {
      build(number: $buildNumber) {
        number
        status(legacy: false)
        storybookUrl
        webUrl
        createdAt
        completedAt
        tests(skip: $skip, limit: $limit) {
          status
          result
          spec {
            name
            component {
              name
              displayName
            }
          }
          parameters {
            viewport
            viewportIsDefault
          }
          mode {
            name
          }
        }
      }
    }
  }
`;
interface ReportQueryResult {
  app: {
    build: {
      number: number;
      status: string;
      storybookUrl: string;
      webUrl: string;
      createdAt: number;
      completedAt: number;
      tests: VisualTest[];
    };
  };
}

interface ReportInput {
  junitReport: Context['options']['junitReport'];
  build: Pick<Context['build'], 'number' | 'reportToken'>;
}

interface ReportOutput {
  reportPath: string;
}

/**
 * Generate a JUnit report XML file for a build.
 *
 * @param deps Narrow set of cross-cutting dependencies the task needs.
 * @param input The report file option and the build to report on.
 *
 * @returns A TaskResult carrying the report's path.
 */
async function runReport(
  deps: Pick<Deps, 'client' | 'log'>,
  input: ReportInput
): Promise<TaskResult<ReportOutput>> {
  const {
    junitReport,
    build: { number: buildNumber },
  } = input;
  const file =
    typeof junitReport === 'boolean' && junitReport
      ? 'chromatic-build-{buildNumber}.xml'
      : junitReport;
  // `runBuild` runs this task only with `--junit-report`, so this only narrows the type.
  if (!file) return { kind: 'skip-self' };

  const reportPath = path.resolve(file.replaceAll('{buildNumber}', String(buildNumber)));

  const build = await queryBuildForReport(deps, input.build);
  const buildTime = (build.completedAt || Date.now()) - build.createdAt;

  const suite: TestSuite = reportBuilder
    .testSuite()
    .name(`Chromatic build ${build.number}`)
    .time(Math.round(buildTime / 1000))
    .timestamp(new Date(build.createdAt).toISOString())
    .property('buildNumber', build.number)
    .property('buildStatus', build.status)
    .property('buildUrl', build.webUrl)
    .property('storybookUrl', build.storybookUrl);

  for (const test of build.tests) {
    generateReportTestCase(suite, test);
  }

  reportBuilder.writeTo(reportPath);
  deps.log.info(wroteReport(reportPath, 'JUnit XML'));

  return { kind: 'continue', output: { reportPath } };
}

const extractReportInput = (ctx: Context): ReportInput => ({
  junitReport: ctx.options.junitReport,
  build: ctx.build,
});

const applyReportOutput = (ctx: Context, output: ReportOutput) => {
  ctx.reportPath = output.reportPath;
};

/**
 * Query the build for the report and return the build with all the paginated tests.
 *
 * @param deps The GraphQL client to query with.
 * @param reportBuild The build to query.
 *
 * @returns The build with all the tests.
 */
const queryBuildForReport = async (
  deps: Pick<Deps, 'client'>,
  reportBuild: ReportInput['build']
) => {
  const limit = 1000;
  let skip = 0;
  const allTests: VisualTest[] = [];

  while (true) {
    const {
      app: { build },
    } = await deps.client.runQuery<ReportQueryResult>(
      ReportQuery,
      { buildNumber: reportBuild.number, skip, limit },
      { headers: { Authorization: `Bearer ${reportBuild.reportToken}` } }
    );

    allTests.push(...build.tests);

    // We've reached the end of the tests, return the build with all the tests.
    if (build.tests.length < limit) {
      return { ...build, tests: allTests };
    }

    skip += limit;
  }
};

/**
 * Generate a single `<testcase>` within a JUnit report and test run with Chromatic.
 *
 * @param suite The test suite we're currently processing.
 * @param test The visual test we're currently processing, contained in `suite`.
 */
const generateReportTestCase = (suite: TestSuite, test: VisualTest) => {
  const { status, result, spec, parameters, mode } = test;
  const testSuffixName = mode.name || `[${parameters.viewport}px]`;
  const suffix = parameters.viewportIsDefault ? '' : testSuffixName;
  const testCase: any = suite.testCase().className(spec.component.name.replaceAll(/[/|]/g, '.')); // transform story path to class path
  testCase.property('result', status).name(`${spec.name} ${suffix}`);

  switch (status) {
    case 'FAILED':
      testCase.error('Server error while capturing snapshot, please try again', status);
      break;
    case 'BROKEN':
      testCase.error('Snapshot is broken due to an error in your Storybook', status);
      break;
    case 'DENIED':
      testCase.failure('Snapshot was denied by a user', status);
      break;
    case 'PENDING':
      testCase.failure('Snapshot contains visual changes and must be reviewed', status);
      break;
    default: {
      if (['SKIPPED', 'PRESERVED'].includes(result)) {
        testCase.skipped();
      }
    }
  }
};

export const reportStep = step({
  name: 'report',
  title: initial.title,
  renderer: clackTaskLogRenderer,
  // A dry run tests no build, so there is nothing to report.
  when: (ctx) => !!ctx.options.junitReport && !ctx.options.dryRun,
  transitions: { pending, success },
  extractInput: extractReportInput,
  run: runReport,
  applyOutput: applyReportOutput,
});
