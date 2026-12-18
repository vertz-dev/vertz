import type {
  CallExpression,
  Expression,
  Identifier,
  ObjectLiteralExpression,
  SourceFile,
} from 'ts-morph';
import { SyntaxKind } from 'ts-morph';
import { createDiagnosticFromLocation } from '../errors';
import type { AppDefinition, MiddlewareRef, ModuleRegistration } from '../ir/types';
import {
  extractObjectLiteral,
  findCallExpressions,
  getArrayElements,
  getPropertyValue,
  getSourceLocation,
  getStringValue,
} from '../utils/ast-helpers';
import { resolveIdentifier } from '../utils/import-resolver';
import { BaseAnalyzer } from './base-analyzer';

/** createServer() serves every route under `apiPrefix`, `/api` unless configured. */
const DEFAULT_API_PREFIX = '/api';

/** Modules whose `createServer` export builds a Vertz app. */
const CREATE_SERVER_MODULES = new Set(['vertz/server', '@vertz/server', '@vertz/core']);

/** `createServer(...)` calls whose `createServer` is imported from a Vertz module. */
function findCreateServerCalls(file: SourceFile): CallExpression[] {
  const imported = file
    .getImportDeclarations()
    .filter((decl) => CREATE_SERVER_MODULES.has(decl.getModuleSpecifierValue()))
    .flatMap((decl) => decl.getNamedImports())
    .filter((named) => named.getName() === 'createServer')
    .map((named) => named.getAliasNode()?.getText() ?? named.getName());
  if (imported.length === 0) return [];

  return file.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => {
    const expr = call.getExpression();
    return expr.isKind(SyntaxKind.Identifier) && imported.includes(expr.getText());
  });
}

interface ChainedCall {
  methodName: string;
  call: CallExpression;
}

export interface AppAnalyzerResult {
  app: AppDefinition;
}

export class AppAnalyzer extends BaseAnalyzer<AppAnalyzerResult> {
  async analyze(): Promise<AppAnalyzerResult> {
    const allAppCalls: { call: CallExpression; file: SourceFile }[] = [];

    for (const file of this.project.getSourceFiles()) {
      // Support both vertz.app() (deprecated) and vertz.server() (preferred)
      const appCalls = [
        ...findCallExpressions(file, 'vertz', 'app'),
        ...findCallExpressions(file, 'vertz', 'server'),
        ...findCreateServerCalls(file),
      ];
      for (const call of appCalls) {
        allAppCalls.push({ call, file });
      }
    }

    if (allAppCalls.length === 0) {
      this.addDiagnostic(
        createDiagnosticFromLocation(
          { sourceFile: '', sourceLine: 0, sourceColumn: 0 },
          {
            severity: 'error',
            code: 'VERTZ_APP_NOT_FOUND',
            message: 'No vertz.app() call found in the project.',
          },
        ),
      );
      return {
        app: {
          apiPrefix: DEFAULT_API_PREFIX,
          globalMiddleware: [],
          moduleRegistrations: [],
          sourceFile: '',
          sourceLine: 0,
          sourceColumn: 0,
        },
      };
    }

    if (allAppCalls.length > 1) {
      const loc = getSourceLocation(allAppCalls[1].call);
      this.addDiagnostic(
        createDiagnosticFromLocation(loc, {
          severity: 'error',
          code: 'VERTZ_APP_DUPLICATE',
          message: 'Multiple vertz.app() calls found. Only one is allowed.',
        }),
      );
    }

    const { call, file } = allAppCalls[0];
    const obj = extractObjectLiteral(call, 0);
    const apiPrefixExpr = obj ? getPropertyValue(obj, 'apiPrefix') : null;
    const apiPrefix = apiPrefixExpr
      ? (getStringValue(apiPrefixExpr) ?? DEFAULT_API_PREFIX)
      : DEFAULT_API_PREFIX;
    const versionExpr = obj ? getPropertyValue(obj, 'version') : null;
    const version = versionExpr ? (getStringValue(versionExpr) ?? undefined) : undefined;
    const loc = getSourceLocation(call);

    const chainedCalls = this.collectChainedCalls(call);
    const globalMiddleware = this.extractMiddlewares(chainedCalls, file);
    const moduleRegistrations = this.extractRegistrations(chainedCalls);

    return {
      app: {
        apiPrefix,
        version,
        globalMiddleware,
        moduleRegistrations,
        ...loc,
      },
    };
  }

  private collectChainedCalls(appCall: CallExpression): ChainedCall[] {
    const results: ChainedCall[] = [];
    let current: Expression = appCall;

    // Walk up the AST to find parent PropertyAccessExpression + CallExpression
    while (current.getParent()?.isKind(SyntaxKind.PropertyAccessExpression)) {
      const propAccess = current.getParentOrThrow();
      if (!propAccess.isKind(SyntaxKind.PropertyAccessExpression)) break;
      const methodName = propAccess.getName();
      const parentCall = propAccess.getParent();
      if (!parentCall?.isKind(SyntaxKind.CallExpression)) break;
      results.push({ methodName, call: parentCall });
      current = parentCall;
    }

    return results;
  }

  private extractMiddlewares(chainedCalls: ChainedCall[], file: SourceFile): MiddlewareRef[] {
    const middleware: MiddlewareRef[] = [];
    for (const { methodName, call } of chainedCalls) {
      if (methodName !== 'middlewares') continue;
      const arrArg = call.getArguments().at(0);
      if (!arrArg) continue;
      const elements = getArrayElements(arrArg as Expression);
      for (const el of elements) {
        if (el.isKind(SyntaxKind.Identifier)) {
          const resolved = resolveIdentifier(el as Identifier, this.project);
          middleware.push({
            name: el.getText(),
            sourceFile: resolved ? resolved.sourceFile.getFilePath() : file.getFilePath(),
          });
        }
      }
    }
    return middleware;
  }

  private extractRegistrations(chainedCalls: ChainedCall[]): ModuleRegistration[] {
    const registrations: ModuleRegistration[] = [];
    for (const { methodName, call } of chainedCalls) {
      if (methodName !== 'register') continue;
      const args = call.getArguments();
      const moduleArg = args.at(0);
      if (!moduleArg) continue;

      const moduleName = moduleArg.isKind(SyntaxKind.Identifier) ? moduleArg.getText() : undefined;

      if (!moduleName) {
        this.addDiagnostic(
          createDiagnosticFromLocation(getSourceLocation(call), {
            severity: 'warning',
            code: 'VERTZ_APP_INLINE_MODULE',
            message:
              '.register() argument should be a module identifier, not an inline expression.',
          }),
        );
        continue;
      }

      const optionsObj = extractObjectLiteral(call, 1);
      const options = optionsObj ? this.extractOptions(optionsObj) : undefined;

      registrations.push({ moduleName, options });
    }
    return registrations;
  }

  private extractOptions(obj: ObjectLiteralExpression): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const prop of obj.getProperties()) {
      if (!prop.isKind(SyntaxKind.PropertyAssignment)) continue;
      const name = prop.getName();
      const init = prop.getInitializerOrThrow();
      const strValue = getStringValue(init);
      if (strValue !== null) {
        result[name] = strValue;
      } else if (init.isKind(SyntaxKind.TrueKeyword)) {
        result[name] = true;
      } else if (init.isKind(SyntaxKind.FalseKeyword)) {
        result[name] = false;
      } else if (init.isKind(SyntaxKind.NumericLiteral)) {
        result[name] = Number(init.getText());
      } else if (init.isKind(SyntaxKind.ObjectLiteralExpression)) {
        result[name] = this.extractOptions(init);
      }
    }
    return result;
  }
}
