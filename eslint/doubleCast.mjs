import { builtinRules } from 'eslint/use-at-your-own-risk';

// A cast through `unknown` or `any` turns off the type checker for the value: an object built by
// hand still compiles after the code it's passed to starts reading a field it leaves out, which is
// then undefined at runtime. Past mistake: doctor built a fake InitialContext in
// bin-src/setup/doctorInput.ts to call build code, until the option registry gave it
// resolveOptions, and three fake StorybookInfoDeps after that. Tests, fakes and fixtures are
// exempt: they build partial inputs on purpose. The rule is core no-restricted-syntax under its own
// name, because each config block's no-restricted-syntax list replaces the ones before it, and
// under its own plugin, because gitThroughModule.mjs already defines `chromatic`.

const doubleCast = {
  selector:
    "TSAsExpression[expression.type='TSAsExpression'][expression.typeAnnotation.type=/^TS(Unknown|Any)Keyword$/]",
  message:
    "Don't cast through `unknown` or `any`: the cast still compiles after the code it's passed to starts reading a field the value leaves out. Call the module's function with the values it needs, and narrow its parameter to the fields it reads if it asks for more. A deliberate exception disables this rule on its line and says why.",
};

export const doubleCasts = [
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    ignores: ['**/*.test.*', '**/__fixtures__/**', '**/*.fake.ts'],
    plugins: { cast: { rules: { 'no-double-cast': builtinRules.get('no-restricted-syntax') } } },
    rules: { 'cast/no-double-cast': ['error', doubleCast] },
  },
];
