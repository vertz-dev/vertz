/**
 * Vertz framework-specific lint rules for oxlint.
 *
 * The UI-only rules (no-wrong-effect, no-body-jsx, no-narrowing-let, no-try-catch-result)
 * were removed with the UI packages. `no-ts-ignore` maps to the built-in
 * typescript/ban-ts-comment.
 */

/** no-double-cast: flag `as unknown as T` double type assertions. */
const noDoubleCast = {
  create(context) {
    return {
      TSAsExpression(node) {
        if (
          node.expression &&
          node.expression.type === 'TSAsExpression' &&
          node.expression.typeAnnotation &&
          node.expression.typeAnnotation.type === 'TSUnknownKeyword'
        ) {
          context.report({
            node: node.expression,
            message:
              'Avoid double type assertion (as unknown as T). This bypasses type safety — consider restructuring the types instead.',
          });
        }
      },
    };
  },
};

/** no-internals-import: block imports from @vertz/core/internals. */
const noInternalsImport = {
  create(context) {
    return {
      ImportDeclaration(node) {
        if (node.source && node.source.value === '@vertz/core/internals') {
          context.report({
            node: node.source,
            message:
              "Do not import from '@vertz/core/internals'. Use the public API from '@vertz/core' instead. Only @vertz/testing may access internals.",
          });
        }
      },
    };
  },
};

/** no-throw-plain-error: prefer VertzException subclasses over plain Error. */
const noThrowPlainError = {
  create(context) {
    return {
      ThrowStatement(node) {
        if (
          node.argument &&
          node.argument.type === 'NewExpression' &&
          node.argument.callee &&
          node.argument.callee.type === 'Identifier' &&
          node.argument.callee.name === 'Error'
        ) {
          context.report({
            node: node.argument,
            message:
              'Prefer throwing a VertzException subclass (e.g. BadRequestException, NotFoundException) instead of plain Error for proper HTTP error responses.',
          });
        }
      },
    };
  },
};

const plugin = {
  meta: {
    name: 'vertz-rules',
  },
  rules: {
    'no-double-cast': noDoubleCast,
    'no-internals-import': noInternalsImport,
    'no-throw-plain-error': noThrowPlainError,
  },
};

export default plugin;
