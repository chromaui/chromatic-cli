import type { Check } from './checks';
import { configFix, DoctorInput } from './doctorInput';

/** What Chromatic says about a project token. */
export interface TokenLookup {
  /** valid: Chromatic knows the token; invalid: it doesn't; unknown: it couldn't be asked. */
  status: 'valid' | 'invalid' | 'unknown';
  /** The token's project, as Project:<id>, when Chromatic tells. */
  projectId?: string;
}

// A Mongo ObjectId, with or without the Project: prefix, as the index and the addon accept it.
const PROJECT_ID = /^(?:Project:)?([\da-f]{24})$/i;

// What doctor asks of the config's projectId, as the docs write it.
const CONFIG_PROJECT_ID = /^Project:[\dA-Fa-f]{24}$/;

/**
 * The ObjectId in a project ID.
 *
 * @param projectId A project ID, such as Project:6af754c5146235893e94bea3.
 *
 * @returns The 24 hex characters, lowercase, or undefined when it isn't a project ID.
 */
export const projectHex = (projectId: string) => PROJECT_ID.exec(projectId)?.[1].toLowerCase();

interface Index {
  url: string;
  /** Ends every request of one lookup together. */
  signal: AbortSignal;
}

async function query(index: Index, body: object, appToken?: string) {
  const response = await fetch(`${index.url}/graphql`, {
    signal: index.signal,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(appToken ? { Authorization: `Bearer ${appToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return response.json();
}

// The project's own ID, which the index lets a project token read since CAP-5987, then the ID
// on its last build, which it always has, for a project with at least one build.
const PROJECT_ID_QUERIES = [
  { query: '{ app { id } }', id: (app: any) => app?.id },
  { query: '{ app { lastBuild { app { id } } } }', id: (app: any) => app?.lastBuild?.app?.id },
];

/**
 * Asks the index for its project's ID, with the session token createAppToken returned.
 *
 * @param index The index, and the signal that ends the lookup.
 * @param appToken The session token.
 *
 * @returns The ID as Project:<id>, or undefined when the index refuses both queries, the project
 * has no builds yet, or the index can't be reached.
 */
async function readProjectId(index: Index, appToken: string) {
  for (const { query: text, id } of PROJECT_ID_QUERIES) {
    try {
      const { data } = await query(index, { query: text }, appToken);
      const found = id(data?.app);
      const hex = typeof found === 'string' ? projectHex(found) : undefined;
      if (hex) return `Project:${hex}`;
    } catch {
      // Unreachable or not JSON: the other query would fail the same way.
      return undefined;
    }
  }
  return undefined;
}

/**
 * Checks a project token with Chromatic and asks which project it's for. When the index doesn't let
 * a project token read its project's ID, the token is still checked.
 *
 * @param token The project token.
 *
 * @returns Whether Chromatic knows the token, and its project when Chromatic tells.
 */
export async function lookUpToken(token: string): Promise<TokenLookup> {
  const index = {
    url: process.env.CHROMATIC_INDEX_URL || 'https://index.chromatic.com',
    // Never hold a CI job on a slow network: give up on the whole lookup and continue unchecked.
    signal: AbortSignal.timeout(10_000),
  };
  try {
    const { data, errors } = await query(index, {
      query:
        'mutation CreateAppTokenMutation($projectToken: String!) { appToken: createAppToken(code: $projectToken) }',
      variables: { projectToken: token },
    });
    if (data?.appToken) {
      return { status: 'valid', projectId: await readProjectId(index, data.appToken) };
    }
    return { status: errors?.[0]?.message?.includes('No app with code') ? 'invalid' : 'unknown' };
  } catch {
    return { status: 'unknown' };
  }
}

const group = 'Environment';

const WHERE =
  "The Visual Tests addon and Chromatic's MCP server read it. Set it to Project: followed by the appId in your project's URL on chromatic.com.";

function couldNotLookUp(lookup: TokenLookup | undefined) {
  if (!lookup) return '';
  if (lookup.status === 'invalid') return "Chromatic doesn't know this project token. ";
  if (lookup.status === 'unknown') return "Doctor couldn't reach Chromatic to look it up. ";
  return "Chromatic didn't say which project the token is for, as with a project that has no builds yet. ";
}

/**
 * A fix that writes the token's project ID to the config file.
 *
 * @param input What loadDoctorInput read.
 * @param id The fix's ID: projectId.add where there's none, projectId.set to replace one.
 * @param verb Add or Set, for the summary.
 *
 * @returns The fix, or undefined when doctor doesn't know the token's project or can't edit the
 * config file.
 */
function writeIdFix(input: DoctorInput, id: string, verb: string) {
  const found = input.projectLookup?.projectId;
  if (!found) return undefined;
  return configFix(
    input,
    'projectId',
    id,
    `${verb} "projectId": "${found}" ${verb === 'Add' ? 'to' : 'in'} the config file`,
    (json) => {
      json.projectId = found;
    },
    { adds: true }
  );
}

function missingCheck(input: DoctorInput): Check {
  const lookup = input.projectLookup;
  const fix = writeIdFix(input, 'projectId.add', 'Add');
  if (!lookup) {
    return {
      group,
      status: 'info',
      title: 'No projectId in the config file',
      detail:
        "The Visual Tests addon and Chromatic's MCP server read it. Run doctor --fix with your project token in CHROMATIC_PROJECT_TOKEN to add it, or set it to Project: followed by the appId in your project's URL on chromatic.com.",
    };
  }
  return {
    group,
    // Doctor knows the ID, so one fix adds it.
    status: fix ? 'warn' : 'info',
    title: 'No projectId in the config file',
    detail: lookup.projectId
      ? `The project token is for ${lookup.projectId}. The Visual Tests addon and Chromatic's MCP server read it.`
      : couldNotLookUp(lookup) + WHERE,
    fix,
  };
}

const OTHER_PROJECT_QUESTION = "Is the project token here this project's?";

function notAnIdCheck(input: DoctorInput, projectId: string): Check {
  const fix = writeIdFix(input, 'projectId.set', 'Set');
  // Never show the value: it may be a project token, pasted with a prefix or spaces around it.
  const token = /chpt_/i.test(projectId);
  // A bare or lowercase-prefixed ID still names a project. When it's another one, the ID or the
  // token may be the wrong one, so ask first, as for a well-formed ID.
  const named = projectHex(projectId);
  const found = input.projectLookup?.projectId;
  const other = named && found && projectHex(found) !== named;
  return {
    group,
    status: 'warn',
    title: token
      ? 'projectId is a project token, not a project ID'
      : "projectId isn't Project: followed by 24 hex characters",
    detail: `${token ? 'Give the token to CI as CHROMATIC_PROJECT_TOKEN instead. ' : ''}${WHERE}`,
    fix: fix && {
      ...fix,
      secrets: [projectId],
      ...(other ? { question: OTHER_PROJECT_QUESTION } : {}),
    },
    inPlace: ['projectId.add'],
  };
}

function comparedCheck(input: DoctorInput, projectId: string): Check {
  const lookup = input.projectLookup;
  // A projectId is there, so there's nothing to add.
  const inPlace = ['projectId.add'];
  // No token to compare with, or init's closing check, which doesn't ask Chromatic.
  if (!lookup) return { group, status: 'pass', title: `projectId is ${projectId}`, inPlace };
  const found = lookup.projectId;
  if (!found) {
    return {
      group,
      status: 'info',
      title: `projectId is ${projectId}; doctor couldn't check it against the project token`,
      detail: couldNotLookUp(lookup).trim(),
      inPlace,
    };
  }
  if (projectHex(found) === projectHex(projectId)) {
    return {
      group,
      status: 'pass',
      title: `projectId ${projectId} is the project token's project`,
      inPlace: [...inPlace, 'projectId.set'],
    };
  }
  const fix = writeIdFix(input, 'projectId.set', 'Set');
  return {
    group,
    status: 'warn',
    title: `projectId ${projectId} is another project's`,
    detail: `The project token is for ${found}. In a repository with several projects, each config file needs its own project's ID, and CI its own project's token.`,
    // The ID or the token may be the wrong one, which doctor can't tell.
    fix: fix && { ...fix, question: OTHER_PROJECT_QUESTION },
    inPlace,
  };
}

/**
 * Checks the config's projectId: offline, that it's Project: and 24 hex characters, not a project
 * token; with a token Chromatic told the project of, that it's that project, and when there's
 * none, a fix that adds it.
 *
 * @param input What loadDoctorInput read, with the token's lookup when doctor made one.
 *
 * @returns One result.
 */
export function projectIdCheck(input: DoctorInput): Check {
  const { projectId } = input.options;
  if (!projectId) return missingCheck(input);
  if (!CONFIG_PROJECT_ID.test(projectId)) return notAnIdCheck(input, projectId);
  return comparedCheck(input, projectId);
}
