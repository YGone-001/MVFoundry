import {createHash} from 'node:crypto';
import {existsSync, lstatSync, readFileSync, realpathSync, statSync} from 'node:fs';
import path from 'node:path';
import * as ts from 'typescript';
import {SceneModuleError} from '../errors';
import type {LoadedSceneModule, SceneModuleConfig} from '../config/types';
import {isInside, resolveProjectRelativePath} from '../workspace/guard';

const MAX_MODULE_BYTES = 512 * 1024;
const MODULE_PATH = /\.(ts|tsx)$/i;

const BANNED_GLOBALS = new Set([
  'fetch',
  'WebSocket',
  'EventSource',
  'Worker',
  'SharedWorker',
  'importScripts',
  'navigator',
  'document',
  'window',
  'self',
  'globalThis',
  'process',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'Date',
  'performance',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'requestAnimationFrame',
  'queueMicrotask',
  'eval',
  'Function',
  'crypto',
  'Atomics',
  'SharedArrayBuffer',
]);

// Scheme check for string literals. It intentionally does not parse or fetch.
const NETWORK_SCHEME = /^(?:https?|wss?|data|blob|file):/i;

// The explicit variable annotation is required for TypeScript to treat a call
// to `fail` as never-returning, which is what narrows the AST node types below.
const fail: (message: string) => never = (message) => {
  throw new SceneModuleError(message);
};

const location = (sourceFile: ts.SourceFile, node: ts.Node): string => {
  const {line, character} = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return `${line + 1}:${character + 1}`;
};

const checkStringValue = (
  sourceFile: ts.SourceFile,
  node: ts.Node,
  value: string,
  moduleId: string,
): void => {
  if (NETWORK_SCHEME.test(value)) {
    fail(
      `Scene module ${moduleId} contains a network or data URL at ${location(sourceFile, node)}; network references are not permitted`,
    );
  }
};

export type SceneModuleSourceExpectation = {
  id: string;
  moduleType: 'canvas2d';
  contractVersion: number;
  styleIds?: readonly string[];
};

/**
 * Resolves the module object literal. Both shapes are supported because both
 * exist in reviewed projects: `export default sceneModule` / `export default
 * {...}` and the named form `export {sceneModule}`. `as const` and `satisfies`
 * wrappers are unwrapped so the literals underneath can be checked.
 */
const moduleObjectFor = (sourceFile: ts.SourceFile): ts.ObjectLiteralExpression | null => {
  const resolveBinding = (name: string): ts.ObjectLiteralExpression | null => {
    let found: ts.ObjectLiteralExpression | null = null;
    const visit = (candidate: ts.Node): void => {
      if (found) return;
      if (
        ts.isVariableDeclaration(candidate) &&
        ts.isIdentifier(candidate.name) &&
        candidate.name.text === name &&
        candidate.initializer
      ) {
        found = unwrap(candidate.initializer);
        return;
      }
      ts.forEachChild(candidate, visit);
    };
    visit(sourceFile);
    return found;
  };

  const unwrap = (node: ts.Expression | undefined): ts.ObjectLiteralExpression | null => {
    if (!node) return null;
    if (ts.isObjectLiteralExpression(node)) return node;
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node)
    ) {
      return unwrap(node.expression);
    }
    if (ts.isIdentifier(node)) return resolveBinding(node.text);
    return null;
  };

  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const resolved = unwrap(statement.expression);
      if (resolved) return resolved;
    }
    if (
      ts.isVariableStatement(statement) &&
      (statement.modifiers ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === 'sceneModule') {
          const resolved = unwrap(declaration.initializer);
          if (resolved) return resolved;
        }
      }
    }
    if (ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        if (element.name.text !== 'sceneModule' && element.name.text !== 'default') continue;
        const resolved = resolveBinding((element.propertyName ?? element.name).text);
        if (resolved) return resolved;
      }
    }
  }
  return null;
};

const moduleProperty = (
  object: ts.ObjectLiteralExpression,
  key: string,
): ts.ObjectLiteralElementLike | null => {
  for (const property of object.properties) {
    const name = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
      ? property.name.text
      : null;
    if (name === key) return property;
  }
  return null;
};

/**
 * Static export-body precheck.
 *
 * The module identity is bound at bundle load today, which is late: a renamed
 * `id`, a bumped `contractVersion` or a `render` that is not a function only
 * surfaces after the trusted bundler has run. This pass reads the literal
 * module object before any bundling and refuses anything it cannot prove.
 */
const assertModuleExportBody = (
  sourceFile: ts.SourceFile,
  moduleId: string,
  expected: SceneModuleSourceExpectation,
): void => {
  const object = moduleObjectFor(sourceFile);
  if (!object) {
    fail(
      `Scene module ${moduleId} must export its module object as the default export or as an exported sceneModule constant`,
    );
  }

  const unwrapExpression = (node: ts.Expression): ts.Expression => {
    let current = node;
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current)
    ) {
      current = current.expression;
    }
    return current;
  };

  const literal = (key: string): ts.Expression => {
    const property = moduleProperty(object, key);
    if (!property || !ts.isPropertyAssignment(property)) {
      fail(`Scene module ${moduleId} must declare ${key} in its module object`);
    }
    return unwrapExpression(property.initializer);
  };

  const idValue = literal('id');
  if (!ts.isStringLiteral(idValue)) {
    fail(`Scene module ${moduleId} must declare id as a string literal`);
  }
  if (idValue.text !== expected.id) {
    fail(`Scene module ${moduleId} declares id "${idValue.text}" but the manifest declares "${expected.id}"`);
  }

  const versionValue = literal('contractVersion');
  if (!ts.isNumericLiteral(versionValue)) {
    fail(`Scene module ${moduleId} must declare contractVersion as a numeric literal`);
  }
  if (Number(versionValue.text) !== expected.contractVersion) {
    fail(
      `Scene module ${moduleId} declares contractVersion ${versionValue.text} but the manifest declares ${expected.contractVersion}`,
    );
  }

  const typeValue = literal('moduleType');
  if (!ts.isStringLiteral(typeValue)) {
    fail(`Scene module ${moduleId} must declare moduleType as a string literal`);
  }
  if (typeValue.text !== expected.moduleType) {
    fail(
      `Scene module ${moduleId} declares moduleType "${typeValue.text}" but only ${expected.moduleType} is supported`,
    );
  }

  const renderProperty = moduleProperty(object, 'render');
  if (!renderProperty) {
    fail(`Scene module ${moduleId} must declare render in its module object`);
  }
  if (ts.isMethodDeclaration(renderProperty)) {
    // Shorthand method syntax `render(ctx) {}` is an accepted literal form.
  } else if (ts.isPropertyAssignment(renderProperty)) {
    const renderValue = unwrapExpression(renderProperty.initializer);
    if (!ts.isArrowFunction(renderValue) && !ts.isFunctionExpression(renderValue)) {
      fail(`Scene module ${moduleId} must declare render as an arrow or function expression`);
    }
  } else {
    fail(`Scene module ${moduleId} must declare render as an arrow, function or method`);
  }

  const stylesProperty = moduleProperty(object, 'supportedStyles');
  if (stylesProperty) {
    if (!ts.isPropertyAssignment(stylesProperty)) {
      fail(`Scene module ${moduleId} must declare supportedStyles as an array literal`);
    }
    const stylesValue = unwrapExpression(stylesProperty.initializer);
    if (!ts.isArrayLiteralExpression(stylesValue)) {
      fail(`Scene module ${moduleId} must declare supportedStyles as an array literal`);
    }
    const styles = stylesValue.elements.map((element) => {
      if (!ts.isStringLiteral(element)) {
        fail(`Scene module ${moduleId} must declare supportedStyles as string literals only`);
      }
      return element.text;
    });
    const missing = (expected.styleIds ?? []).filter((styleId) => !styles.includes(styleId));
    if (missing.length > 0) {
      fail(
        `Scene module ${moduleId} does not declare the manifest style(s): ${missing.join(', ')}`,
      );
    }
  } else if ((expected.styleIds ?? []).length > 0) {
    fail(
      `Scene module ${moduleId} must declare supportedStyles for the manifest style(s): ${(expected.styleIds ?? []).join(', ')}`,
    );
  }
};

/**
 * Static source policy for trusted project modules. This is a rejection policy,
 * not a sandbox: it removes imports and common network, clock and randomness
 * entry points, but it cannot prove arbitrary TypeScript is benign.
 */
export const assertProjectSceneModuleSource = (
  sourceText: string,
  fileName: string,
  moduleId: string,
  expected?: SceneModuleSourceExpectation,
): void => {
  const scriptKind = path.extname(fileName).toLowerCase() === '.tsx' ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, true, scriptKind);

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node)) {
      fail(`Scene module ${moduleId} must be self-contained; import declarations are not permitted`);
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      fail(`Scene module ${moduleId} must be self-contained; re-exports are not permitted`);
    }
    if (ts.isMetaProperty(node)) {
      fail(`Scene module ${moduleId} must not use import.meta`);
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        fail(`Scene module ${moduleId} must not use dynamic import`);
      }
      if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
        fail(`Scene module ${moduleId} must not use require()`);
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Function') {
      fail(`Scene module ${moduleId} must not construct functions from strings`);
    }
    if (ts.isIdentifier(node)) {
      if (BANNED_GLOBALS.has(node.text) || node.text.toLowerCase().endsWith('httprequest')) {
        fail(
          `Scene module ${moduleId} references forbidden global ${node.text} at ${location(sourceFile, node)}`,
        );
      }
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'Math' &&
      node.name.text === 'random'
    ) {
      fail(`Scene module ${moduleId} must not use Math.random; animation must be frame-derived`);
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      checkStringValue(sourceFile, node, node.text, moduleId);
    }
    if (ts.isTemplateExpression(node)) {
      checkStringValue(sourceFile, node, node.head.text, moduleId);
      for (const span of node.templateSpans) {
        checkStringValue(sourceFile, span.literal, span.literal.text, moduleId);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  if (expected) assertModuleExportBody(sourceFile, moduleId, expected);
};

const assertUnlinkedPath = (projectDir: string, relativePath: string, moduleId: string): void => {
  const projectRoot = realpathSync(projectDir);
  const segments = relativePath.split('/');
  let current = projectRoot;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    if (!existsSync(current)) {
      fail(`Scene module ${moduleId} path does not exist: ${relativePath}`);
    }
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) {
      fail(`Scene module ${moduleId} path must not contain symlinks or junctions: ${relativePath}`);
    }
    const real = realpathSync(current);
    if (!isInside(projectRoot, real)) {
      fail(`Scene module ${moduleId} path escapes the project: ${relativePath}`);
    }
    if (index < segments.length - 1 && !stat.isDirectory()) {
      fail(`Scene module ${moduleId} path component is not a directory: ${relativePath}`);
    }
    if (index === segments.length - 1 && !stat.isFile()) {
      fail(`Scene module ${moduleId} path is not a regular file: ${relativePath}`);
    }
  }
};

const hashBytes = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

export const loadProjectSceneModules = (
  projectDir: string,
  modules: readonly SceneModuleConfig[],
  options: {engineRoot?: string} = {},
): LoadedSceneModule[] => {
  return modules.map((module) => {
    if (!MODULE_PATH.test(module.path)) {
      fail(`Scene module ${module.id} must use a .ts or .tsx implementation file`);
    }
    assertUnlinkedPath(projectDir, module.path, module.id);
    const absolutePath = resolveProjectRelativePath(projectDir, module.path, {
      engineRoot: options.engineRoot,
      mustExist: true,
    });
    if (!statSync(absolutePath).isFile()) {
      fail(`Scene module ${module.id} path is not a regular file: ${module.path}`);
    }
    const bytes = readFileSync(absolutePath);
    if (bytes.length === 0 || bytes.length > MAX_MODULE_BYTES) {
      fail(
        `Scene module ${module.id} must be between 1 and ${MAX_MODULE_BYTES} bytes`,
      );
    }
    const computedSha256 = hashBytes(bytes);
    if (computedSha256 !== module.sha256) {
      fail(
        `Scene module ${module.id} SHA256 mismatch: expected ${module.sha256}, received ${computedSha256}`,
      );
    }
    const sourceText = bytes.toString('utf8');
    if (sourceText.includes('\0')) fail(`Scene module ${module.id} contains NUL bytes`);
    assertProjectSceneModuleSource(sourceText, absolutePath, module.id, {
      id: module.id,
      moduleType: module.moduleType,
      contractVersion: module.contractVersion,
      styleIds: module.styleIds,
    });
    return {
      ...module,
      absolutePath,
      computedSha256,
      sourceText,
      sourceBytes: Uint8Array.from(bytes),
    };
  });
};
