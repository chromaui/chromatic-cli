import crypto from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { emailHash } from './emailHash';

describe('emailHash', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['', 'd41d8cd98f00b204e9800998ecf8427e'],
    ['MyEmailAddress@example.com ', '0bc83cb571cd1c50ba6f3e8a78ef1346'],
    ['  pin@example.com\n', '903a79bf5a4191f11b25775c48030745'],
    ['üñîçødé@example.com', 'bcc50f8ed8651c36a9af67b33fec7d18'],
    // 55, 56, and 80 bytes exercise single-block vs. two-block RFC 1321 length padding boundaries.
    ['a'.repeat(55), 'ef1772b6dff9a122358552954ad0df65'],
    ['a'.repeat(56), '3b0c8ac703f828b04c6c197006d17218'],
    [
      'very.long.local.part.that.crosses.the.sixty.four.byte.block.boundary@example.com',
      'bee00a7b5abd5fec4ee41e31ef79f42d',
    ],
  ])('matches the Gravatar-style MD5 hex digest for %j', (email, expected) => {
    expect(emailHash(email)).toBe(expected);
  });

  it('does not call Node crypto.createHash so FIPS-restricted runtimes still succeed', () => {
    const createHashSpy = vi.spyOn(crypto, 'createHash').mockImplementation(() => {
      throw Object.assign(new Error('error:0308010C:digital envelope routines::unsupported'), {
        code: 'ERR_OSSL_EVP_UNSUPPORTED',
      });
    });

    expect(emailHash('  Pin@Example.com ')).toBe('903a79bf5a4191f11b25775c48030745');
    expect(createHashSpy).not.toHaveBeenCalled();
  });
});
