// Promise.all(items.map(fn)) starts fn for every item at once. When fn spawns git, reads files, or
// makes requests, a large list starts thousands at once. This rule asks for a limit on each one.

const FAN_OUT = new Set(['all', 'allSettled', 'any']);

/**
 * Whether a callee is `Promise.all`, `Promise.allSettled` or `Promise.any`.
 *
 * @parameter {import('eslint').Rule.Node} callee The callee.
 *
 * @returns {boolean} True for one of them.
 */
function isPromiseFanOut(callee) {
  return (
    callee.type === 'MemberExpression' &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'Promise' &&
    callee.property.type === 'Identifier' &&
    FAN_OUT.has(callee.property.name)
  );
}

/**
 * Whether a node is a call to a `.map` method.
 *
 * @parameter {import('eslint').Rule.Node | undefined} node The node.
 *
 * @returns {boolean} True for `x.map(...)`.
 */
function isMapCall(node) {
  return (
    node?.type === 'CallExpression' &&
    node.callee.type === 'MemberExpression' &&
    node.callee.property.type === 'Identifier' &&
    node.callee.property.name === 'map'
  );
}

/**
 * Whether a node is an inline function.
 *
 * @parameter {import('eslint').Rule.Node | undefined} node The node.
 *
 * @returns {boolean} True for an arrow function or function expression.
 */
function isInlineFunction(node) {
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
}

/**
 * The one expression a callback returns: its expression body, or the argument of a block body
 * that starts with that `return`. Anything that runs before it could start work for every
 * item at once, so other shapes are flagged rather than analyzed.
 *
 * @parameter {import('eslint').Rule.Node} fn The callback.
 *
 * @returns {import('eslint').Rule.Node | null | undefined} The returned expression, if the callback
 * has that shape.
 */
function soleReturn(fn) {
  if (fn.body.type !== 'BlockStatement') return fn.body;
  const [statement] = fn.body.body;
  return statement?.type === 'ReturnStatement' ? statement.argument : undefined;
}

// Arguments that start nothing when they are evaluated.
const INERT_ARGUMENTS = new Set([
  'ArrowFunctionExpression',
  'FunctionExpression',
  'Identifier',
  'Literal',
]);

/**
 * Whether a parameter binds names without running anything: an identifier, or destructuring
 * with no defaults and no computed keys.
 *
 * @parameter {import('eslint').Rule.Node | null} parameter The parameter or pattern.
 *
 * @returns {boolean} True when binding it evaluates no expression.
 */
function isPlainBinding(parameter) {
  switch (parameter?.type) {
    case 'Identifier':
      return true;
    case 'RestElement':
      return isPlainBinding(parameter.argument);
    case 'ArrayPattern':
      return parameter.elements.every((element) => element === null || isPlainBinding(element));
    case 'ObjectPattern':
      return parameter.properties.every((property) =>
        property.type === 'RestElement'
          ? isPlainBinding(property)
          : !property.computed && isPlainBinding(property.value)
      );
    default:
      return false;
  }
}

/**
 * Whether an expression calls a limiter made by `pLimit(...)` imported from `p-limit`, with
 * arguments that start no work. A callback that is only this call can't declare its own limiter,
 * so every item shares it.
 *
 * @parameter {import('eslint').Rule.RuleContext} context The rule context.
 * @parameter {import('eslint').Rule.Node | null | undefined} call The returned expression.
 *
 * @returns {boolean} True when the callee is such a limiter.
 */
function callsSharedLimiter(context, call) {
  if (call?.type !== 'CallExpression' || call.callee.type !== 'Identifier') return false;
  if (!call.arguments.every((argument) => INERT_ARGUMENTS.has(argument.type))) return false;
  const limiter = findVariable(context.sourceCode.getScope(call), call.callee.name)?.defs[0]?.node;
  return limiter?.type === 'VariableDeclarator' && isPLimitCall(context, limiter.init);
}

/**
 * Whether a node calls the default export of `p-limit`, resolved where the call is.
 *
 * @parameter {import('eslint').Rule.RuleContext} context The rule context.
 * @parameter {import('eslint').Rule.Node | null} init The node.
 *
 * @returns {boolean} True for `pLimit(...)`.
 */
function isPLimitCall(context, init) {
  if (init?.type !== 'CallExpression' || init.callee.type !== 'Identifier') return false;
  const factory = findVariable(context.sourceCode.getScope(init), init.callee.name)?.defs[0];
  return factory?.type === 'ImportBinding' && factory.parent.source.value === 'p-limit';
}

/**
 * Looks a name up through the enclosing scopes.
 *
 * @parameter {import('eslint').Scope.Scope | null} scope The innermost scope.
 * @parameter {string} name The variable name.
 *
 * @returns {import('eslint').Scope.Variable | undefined} The variable, if declared.
 */
function findVariable(scope, name) {
  for (let current = scope; current; current = current.upper) {
    const variable = current.set.get(name);
    if (variable) return variable;
  }
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Require a concurrency limit on Promise.all over .map' },
    schema: [],
    messages: {
      unbounded:
        'Promise.{{method}} over .map starts every call at once. Use mapLimit(items, limit, fn) from node-src/lib/mapLimit.ts with an explicit limit, and say why that number. To keep allSettled or any, make the whole callback body a call to a shared pLimit limiter, such as (item) => limit(() => work(item)).',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const [list] = node.arguments;
        if (!isPromiseFanOut(node.callee) || !isMapCall(list)) return;
        const [callback] = list.arguments;
        if (
          isInlineFunction(callback) &&
          callback.params.every((parameter) => isPlainBinding(parameter)) &&
          callsSharedLimiter(context, soleReturn(callback))
        ) {
          return;
        }
        context.report({
          node,
          messageId: 'unbounded',
          data: { method: node.callee.property.name },
        });
      },
    };
  },
};
