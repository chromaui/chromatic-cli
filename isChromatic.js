/* eslint-disable unicorn/prefer-module -- package.json's `require` export loads this file, so it stays CommonJS; isChromatic.mjs is the ES module copy */

module.exports = function isChromatic(windowArgument) {
  const windowToCheck = windowArgument || (globalThis.window !== undefined && globalThis);
  return !!(
    windowToCheck &&
    (/Chromatic/.test(windowToCheck.navigator.userAgent) ||
      /chromatic=true/.test(windowToCheck.location.href))
  );
};
