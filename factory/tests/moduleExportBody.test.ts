import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertProjectSceneModuleSource,
  type SceneModuleSourceExpectation,
} from '../src/project/sceneModules';

const expected = (
  overrides: Partial<SceneModuleSourceExpectation> = {},
): SceneModuleSourceExpectation => ({
  id: 'demo',
  moduleType: 'canvas2d',
  contractVersion: 1,
  ...overrides,
});

const moduleSource = (body: string, tail = 'export default sceneModule;\n'): string =>
  `const sceneModule = {${body}};\n${tail}`;

const valid = "id:'demo',contractVersion:1,moduleType:'canvas2d',render(){}";

const check = (text: string, expectation = expected()): void =>
  assertProjectSceneModuleSource(text, 'scenes/demo.ts', 'demo', expectation);

test('M3: a literal module object with matching identity passes', () => {
  assert.doesNotThrow(() => check(moduleSource(valid)));
});

test('M3: both export shapes and `as const` wrappers are accepted', () => {
  assert.doesNotThrow(() => check(moduleSource(valid, 'export {sceneModule};\n')));
  assert.doesNotThrow(() =>
    check(
      "const sceneModule = {id:'demo' as const, contractVersion:1, moduleType:'canvas2d' as const, supportedStyles:['retro-pixel'] as string[], render: () => {}};\nexport default sceneModule;\n",
      expected({styleIds: ['retro-pixel']}),
    ),
  );
});

test('M3: an identity mismatch is refused before bundling', () => {
  assert.throws(
    () => check(moduleSource(valid.replace("id:'demo'", "id:'other'"))),
    /declares id "other" but the manifest declares "demo"/,
  );
  assert.throws(
    () => check(moduleSource(valid.replace('contractVersion:1', 'contractVersion:2'))),
    /declares contractVersion 2 but the manifest declares 1/,
  );
  assert.throws(
    () => check(moduleSource(valid.replace("moduleType:'canvas2d'", "moduleType:'dom'"))),
    /only canvas2d is supported/,
  );
});

test('M3: non-literal identity values are refused instead of guessed', () => {
  assert.throws(
    () => check(moduleSource("id:IDENTITY,contractVersion:1,moduleType:'canvas2d',render(){}")),
    /must declare id as a string literal/,
  );
  assert.throws(
    () => check(moduleSource("id:'demo',contractVersion:VERSION,moduleType:'canvas2d',render(){}")),
    /must declare contractVersion as a numeric literal/,
  );
  assert.throws(
    () => check(moduleSource("id:'demo',contractVersion:1,moduleType:'canvas2d',render: draw)")),
    /must declare render as an arrow or function expression/,
  );
});

test('M3: a missing export body is refused', () => {
  assert.throws(
    () => check('export const unrelated = 1;\n'),
    /must export its module object/,
  );
  assert.throws(
    () => check(moduleSource("id:'demo',contractVersion:1,moduleType:'canvas2d'")),
    /must declare render in its module object/,
  );
});

test('M3: the declared styles must cover the manifest style', () => {
  assert.throws(
    () =>
      check(
        moduleSource(valid.replace("moduleType:'canvas2d'", "moduleType:'canvas2d',supportedStyles:['ink-watercolor']")),
        expected({styleIds: ['retro-pixel']}),
      ),
    /does not declare the manifest style\(s\): retro-pixel/,
  );
  assert.throws(
    () => check(moduleSource(valid), expected({styleIds: ['retro-pixel']})),
    /must declare supportedStyles for the manifest style\(s\): retro-pixel/,
  );
  assert.throws(
    () =>
      check(
        moduleSource(valid.replace("moduleType:'canvas2d'", "moduleType:'canvas2d',supportedStyles:STYLES")),
        expected({styleIds: ['retro-pixel']}),
      ),
    /must declare supportedStyles as an array literal/,
  );
});
