import { describe, expect, it, vi } from 'vitest';

import { AuthDeps, AuthInput, authStep } from './auth';

const runAuth = authStep.run;

const buildDeps = (overrides: Partial<AuthDeps> = {}): AuthDeps => ({
  client: { runQuery: vi.fn(), setAuthorization: vi.fn() } as any,
  env: { CHROMATIC_INDEX_URL: 'https://index.chromatic.com' } as any,
  log: { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() } as any,
  ...overrides,
});

const appInfoResult = (isReactNativeApp: boolean) => ({
  app: { features: { isReactNativeApp } },
});

describe('runAuth', () => {
  it('updates the GraphQL client with an app token from the index', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    client.runQuery
      .mockResolvedValueOnce({ appToken: 'app-token' })
      .mockResolvedValueOnce(appInfoResult(false));
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = { mode: 'app', projectToken: 'test' };
    const result = await runAuth(deps, input);

    expect(client.setAuthorization).toHaveBeenCalledWith('app-token');
    expect(result).toEqual({ kind: 'continue', output: { isReactNativeApp: false } });
  });

  it('supports projectId + userToken (cli mode)', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    client.runQuery
      .mockResolvedValueOnce({ cliToken: 'cli-token' })
      .mockResolvedValueOnce(appInfoResult(false));
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = {
      mode: 'cli',
      projectId: 'Project:abc123',
      userToken: 'user-token',
      projectToken: 'test',
    };
    const result = await runAuth(deps, input);

    expect(client.setAuthorization).toHaveBeenCalledWith('cli-token');
    expect(result).toEqual({ kind: 'continue', output: { isReactNativeApp: false } });
  });

  it('returns isReactNativeApp: true when the pre-flight query says so', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    client.runQuery
      .mockResolvedValueOnce({ appToken: 'app-token' })
      .mockResolvedValueOnce(appInfoResult(true));
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = { mode: 'app', projectToken: 'test' };
    const result = await runAuth(deps, input);

    expect(result).toEqual({ kind: 'continue', output: { isReactNativeApp: true } });
  });

  it('defaults isReactNativeApp to false when the pre-flight query fails', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    client.runQuery
      .mockResolvedValueOnce({ appToken: 'app-token' })
      .mockRejectedValueOnce(new Error('network error'));
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = { mode: 'app', projectToken: 'test' };
    const result = await runAuth(deps, input);

    expect(result).toEqual({ kind: 'continue', output: { isReactNativeApp: false } });
  });

  it('throws invalidProjectId on "No Access"', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    client.runQuery.mockRejectedValue({ message: 'No Access' });
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = {
      mode: 'cli',
      projectId: 'Project:abc',
      userToken: 'tok',
      projectToken: 'test',
    };
    const error = await runAuth(deps, input).catch((error_) => error_);

    // A user error, so it isn't reported to Sentry and the task logs its own message
    expect(error.name).toBe('TaskFailure');
    expect(error).toMatchObject({ exitCode: 202, userError: true });
    expect(error.message).toMatch(/Invalid project ID: Project:abc/);
    expect(deps.log.error).toHaveBeenCalledWith(error.message);
  });

  // Pins today's output, which names an empty project ID for a project token (CAP-6403).
  it('throws invalidProjectId with an empty ID on "No Access" for a project token', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    client.runQuery.mockRejectedValue({ message: 'No Access' });
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = { mode: 'app', projectToken: 'test' };
    const error = await runAuth(deps, input).catch((error_) => error_);

    expect(error).toMatchObject({ exitCode: 202, userError: true });
    expect(error.message).toMatch(/Invalid project ID: \n/);
    expect(deps.log.error).toHaveBeenCalledWith(error.message);
  });

  it('defaults isReactNativeApp to false when the app has no features', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    client.runQuery
      .mockResolvedValueOnce({ appToken: 'app-token' })
      .mockResolvedValueOnce({ app: { features: null } })
      .mockResolvedValueOnce({ appToken: 'app-token' })
      .mockResolvedValueOnce({ app: { features: { isReactNativeApp: null } } });
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = { mode: 'app', projectToken: 'test' };
    const output = { kind: 'continue', output: { isReactNativeApp: false } };
    expect(await runAuth(deps, input)).toEqual(output);
    expect(await runAuth(deps, input)).toEqual(output);
    expect(deps.log.warn).not.toHaveBeenCalled();
  });

  it('throws invalidProjectToken on "No app with code"', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    client.runQuery.mockRejectedValue({ message: "No app with code 'bad-token' found" });
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = { mode: 'app', projectToken: 'bad-token' };
    const error = await runAuth(deps, input).catch((error_) => error_);

    // A user error, so it isn't reported to Sentry and the task logs its own message
    expect(error.name).toBe('TaskFailure');
    expect(error).toMatchObject({ exitCode: 202, userError: true });
    expect(error.message).not.toContain('bad-token');
    expect(deps.log.error).toHaveBeenCalledWith(
      expect.stringMatching(/Invalid .*--project-token.* 'bad-token'/)
    );
  });

  it('rethrows other errors unchanged', async () => {
    const client = { runQuery: vi.fn(), setAuthorization: vi.fn() };
    const error = { name: 'GraphQLError', message: 'Must login' };
    client.runQuery.mockRejectedValue(error);
    const deps = buildDeps({ client: client as any });

    const input: AuthInput = {
      mode: 'cli',
      projectId: 'Project:abc',
      userToken: 'expired',
      projectToken: 'test',
    };
    await expect(runAuth(deps, input)).rejects.toBe(error);
  });
});
