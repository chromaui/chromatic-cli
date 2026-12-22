import getProxyAgent from '../../node-src/io/getProxyAgent';
import HTTPClient from '../../node-src/io/httpClient';
import getEnvironment from '../../node-src/lib/getEnvironment';
import { CreateAppTokenMutation } from '../../node-src/tasks/auth';
import type { Check } from './checks';
import { configFix, DoctorInput } from './doctorInput';
import { silentLog } from './git';

/** What Chromatic says about a project token. */
export interface TokenLookup {
  /** valid: Chromatic knows the token; invalid: it doesn't; unknown: it couldn't be asked. */
  status: 'valid' | 'invalid' | 'unknown';
  /** The token's project, as Project:<id>, when Chromatic tells. */
  projectId?: string;
  /** Whether Chromatic builds the token's project as a React Native app, when Chromatic tells. */
  isReactNativeApp?: boolean;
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
  /** Sends the requests through the user's proxy, as a build does. */
  http: HTTPClient;
  /** Ends every request of one lookup together. */
  signal: AbortSignal;
}

async function query(index: Index, body: object, appToken?: string) {
  const url = `${index.url}/graphql`;
  const response = await index.http.fetch(url, {
    signal: index.signal,
    // The signal also ends a CONNECT the proxy never answers, which would keep the process alive.
    agent: getProxyAgent(index.http, url, { signal: index.signal }),
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(appToken ? { Authorization: `Bearer ${appToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return response.json() as any;
}

/**
 * Asks the index for its project's ID, with the session token createAppToken returned. The index
 * lets a project token read `app { id }` since CAP-5987.
 *
 * @param index The index, and the signal that ends the lookup.
 * @param appToken The session token.
 *
 * @returns The ID as Project:<id>, or undefined when the index refuses the query or can't be
 * reached.
 */
async function readProjectId(index: Index, appToken: string) {
  try {
    const { data } = await query(index, { query: '{ app { id } }' }, appToken);
    const found = data?.app?.id;
    const hex = typeof found === 'string' ? projectHex(found) : undefined;
    return hex && `Project:${hex}`;
  } catch {
    return undefined;
  }
}

/**
 * Asks the index whether it builds its project as a React Native app, the way a build asks before
 * it starts. A web project's answer is null.
 *
 * @param index The index, and the signal that ends the lookup.
 * @param appToken The session token.
 *
 * @returns The answer, or undefined when the index refuses the query or can't be reached.
 */
async function readIsReactNativeApp(index: Index, appToken: string) {
  try {
    const { data } = await query(
      index,
      { query: '{ app { features { isReactNativeApp } } }' },
      appToken
    );
    // As in the build, features without isReactNativeApp, or null, is a web project.
    return data?.app?.features ? data.app.features.isReactNativeApp === true : undefined;
  } catch {
    return undefined;
  }
}

// One lookup per token and index in a run: init's token step, then doctor's checks and rechecks.
const lookups = new Map<string, Promise<TokenLookup>>();

/**
 * Checks a project token with Chromatic and asks which project it's for and whether it builds it as
 * React Native. When the index doesn't let a project token read its project's ID, the token is
 * still checked. A run asks once per token.
 *
 * @param token The project token.
 *
 * @returns Whether Chromatic knows the token, and its project when Chromatic tells.
 */
export function lookUpToken(token: string) {
  const url = process.env.CHROMATIC_INDEX_URL || 'https://index.chromatic.com';
  const key = `${url} ${token}`;
  let lookup = lookups.get(key);
  if (!lookup) {
    lookup = askIndex(url, token);
    lookups.set(key, lookup);
  }
  return lookup;
}

async function askIndex(url: string, token: string): Promise<TokenLookup> {
  // Never hold a CI job on a slow network: give up on the whole lookup and continue unchecked.
  const index = {
    url,
    http: new HTTPClient({ env: getEnvironment(), log: silentLog() }),
    signal: AbortSignal.timeout(10_000),
  };
  try {
    const { data, errors } = await query(index, {
      query: CreateAppTokenMutation,
      variables: { projectToken: token },
    });
    if (data?.appToken) {
      // Asked apart, so an index that refuses one still answers the other.
      const [projectId, isReactNativeApp] = await Promise.all([
        readProjectId(index, data.appToken),
        readIsReactNativeApp(index, data.appToken),
      ]);
      return { status: 'valid', projectId, isReactNativeApp };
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
  return "Chromatic didn't say which project the token is for. ";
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
  // No token to compare with.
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
