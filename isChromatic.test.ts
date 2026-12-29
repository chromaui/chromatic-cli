import { describe, expect, it } from 'vitest';

import isChromatic from './isChromatic';

describe('with window arg', () => {
  it.each([
    ['returns false', 'Chrome', 'https://example.com', false],
    [
      'returns true if location.href contains chromatic=true queryparam',
      'Chrome',
      'https://example.com?chromatic=true',
      true,
    ],
    [
      'returns true if userAgent contains Chromatic',
      'Chromium(Chromatic)',
      'https://example.com',
      true,
    ],
  ])('%s', (_, userAgent, href, expected) => {
    expect(
      isChromatic({ navigator: { userAgent }, location: new URL(href) } as any as Window)
    ).toBe(expected);
  });
});
