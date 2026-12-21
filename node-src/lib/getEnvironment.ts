export interface Environment {
  CHROMATIC_DNS_FAILOVER_SERVERS: string[];
  CHROMATIC_DNS_SERVERS: string[];
  CHROMATIC_HASH_CONCURRENCY: number;
  CHROMATIC_INDEX_URL: string;
  CHROMATIC_NOTIFY_SERVICE_URL: string;
  CHROMATIC_OUTPUT_INTERVAL: number;
  CHROMATIC_POLL_INTERVAL: number;
  CHROMATIC_PROJECT_TOKEN?: string;
  CHROMATIC_RETRIES: number;
  CHROMATIC_SHARE_PROGRESS_INTERVAL: number;
  CHROMATIC_STORYBOOK_VERSION?: string;
  CHROMATIC_TURBOSNAP_DISABLE_HASHES: boolean;
  CHROMATIC_TURBOSNAP_DISABLE_V1: boolean;
  CHROMATIC_TURBOSNAP_PACKAGE_CONCURRENCY: number;
  /**
   * Experimental, off by default: TurboSnap 2.0 hashes TypeScript files with their types stripped,
   * so an edit that changes only types recaptures no stories.
   */
  CHROMATIC_TURBOSNAP_STRIP_TYPES: boolean;
  CHROMATIC_UPGRADE_TIMEOUT: number;
  // Optional, since Node API callers may pass their own `env` without it.
  CHROMATIC_UPLOAD_TIMEOUT?: number;
  ENVIRONMENT_WHITELIST: RegExp[];
  HTTP_PROXY?: string;
  HTTPS_PROXY?: string;
  STORYBOOK_BUILD_TIMEOUT: number;
  STORYBOOK_VERIFY_TIMEOUT: number;
  STORYBOOK_NODE_ENV: string;
}

const {
  CHROMATIC_DNS_FAILOVER_SERVERS = '1.1.1.1, 8.8.8.8', // Cloudflare, Google
  CHROMATIC_DNS_SERVERS = '',
  CHROMATIC_HASH_CONCURRENCY = '48',
  CHROMATIC_INDEX_URL = 'https://index.chromatic.com',
  CHROMATIC_NOTIFY_SERVICE_URL,
  CHROMATIC_OUTPUT_INTERVAL = String(10 * 1000),
  CHROMATIC_POLL_INTERVAL = String(1000),
  CHROMATIC_PROJECT_TOKEN,
  CHROMATIC_RETRIES = '5',
  CHROMATIC_SHARE_PROGRESS_INTERVAL = String(100),
  CHROMATIC_STORYBOOK_VERSION,
  CHROMATIC_TURBOSNAP_DISABLE_HASHES,
  CHROMATIC_TURBOSNAP_DISABLE_V1,
  CHROMATIC_TURBOSNAP_PACKAGE_CONCURRENCY = String(1),
  CHROMATIC_TURBOSNAP_STRIP_TYPES,
  CHROMATIC_UPGRADE_TIMEOUT = String(60 * 60 * 1000),
  CHROMATIC_UPLOAD_TIMEOUT, // Defaults in `uploadTimeout`.
  HTTP_PROXY = process.env.http_proxy,
  HTTPS_PROXY = process.env.https_proxy,
  STORYBOOK_BUILD_TIMEOUT = String(10 * 60 * 1000),
  STORYBOOK_VERIFY_TIMEOUT = String(3 * 60 * 1000),
  STORYBOOK_NODE_ENV = 'production',
} = process.env;

const ENVIRONMENT_WHITELIST = [/^GERRIT/, /^TRAVIS/];

/**
 * Parse variables from the process environment.
 *
 * @returns An object containing parsed environment variables.
 */
export default function getEnvironment(): Environment {
  return {
    CHROMATIC_DNS_FAILOVER_SERVERS: CHROMATIC_DNS_FAILOVER_SERVERS.split(',')
      .map((ip) => ip.trim())
      .filter(Boolean),
    CHROMATIC_DNS_SERVERS: CHROMATIC_DNS_SERVERS.split(',')
      .map((ip) => ip.trim())
      .filter(Boolean),
    CHROMATIC_HASH_CONCURRENCY: Number.parseInt(CHROMATIC_HASH_CONCURRENCY, 10),
    CHROMATIC_INDEX_URL,
    CHROMATIC_NOTIFY_SERVICE_URL:
      CHROMATIC_NOTIFY_SERVICE_URL || getNotifyServiceUrl(CHROMATIC_INDEX_URL),
    CHROMATIC_OUTPUT_INTERVAL: Number.parseInt(CHROMATIC_OUTPUT_INTERVAL, 10),
    CHROMATIC_POLL_INTERVAL: Number.parseInt(CHROMATIC_POLL_INTERVAL, 10),
    CHROMATIC_PROJECT_TOKEN,
    CHROMATIC_RETRIES: Number.parseInt(CHROMATIC_RETRIES, 10),
    CHROMATIC_SHARE_PROGRESS_INTERVAL: Number.parseInt(CHROMATIC_SHARE_PROGRESS_INTERVAL, 10),
    CHROMATIC_STORYBOOK_VERSION,
    CHROMATIC_TURBOSNAP_DISABLE_HASHES: CHROMATIC_TURBOSNAP_DISABLE_HASHES === 'true',
    CHROMATIC_TURBOSNAP_DISABLE_V1: CHROMATIC_TURBOSNAP_DISABLE_V1 === 'true',
    CHROMATIC_TURBOSNAP_PACKAGE_CONCURRENCY: Number.parseInt(
      CHROMATIC_TURBOSNAP_PACKAGE_CONCURRENCY,
      10
    ),
    CHROMATIC_TURBOSNAP_STRIP_TYPES: CHROMATIC_TURBOSNAP_STRIP_TYPES === 'true',
    CHROMATIC_UPGRADE_TIMEOUT: Number.parseInt(CHROMATIC_UPGRADE_TIMEOUT, 10),
    CHROMATIC_UPLOAD_TIMEOUT: CHROMATIC_UPLOAD_TIMEOUT
      ? Number(CHROMATIC_UPLOAD_TIMEOUT)
      : undefined,
    ENVIRONMENT_WHITELIST,
    HTTP_PROXY,
    HTTPS_PROXY,
    STORYBOOK_BUILD_TIMEOUT: Number.parseInt(STORYBOOK_BUILD_TIMEOUT, 10),
    STORYBOOK_VERIFY_TIMEOUT: Number.parseInt(STORYBOOK_VERIFY_TIMEOUT, 10),
    STORYBOOK_NODE_ENV,
  };
}

function getNotifyServiceUrl(indexUrl: string) {
  if (indexUrl.includes('dev')) {
    return 'wss://notify.dev-chromatic.com';
  }

  if (indexUrl.includes('staging')) {
    return 'wss://notify.staging-chromatic.com';
  }

  return 'wss://notify.chromatic.com';
}
