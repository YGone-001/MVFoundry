import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {ConfigValidationError} from '../src/errors';
import {
  ALL_SHOT_PARAM_KEYS,
  SHOT_PARAM_KEYS,
  shotParamKeysFor,
  unsupportedShotParamKeys,
} from '../src/scenes/shotParams';
import {validateProjectConfig} from '../src/config/validate';
import {REPO_ROOT} from './helpers';

const exampleProject = (name: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(
      path.join(REPO_ROOT, 'factory', 'examples', 'projects', name, 'project.json'),
      'utf8',
    ),
  ) as Record<string, unknown>;

const firstShot = (project: Record<string, unknown>): Record<string, unknown> => {
  const chapters = project.chapters as Array<{shots: Array<Record<string, unknown>>}>;
  return chapters[0].shots[0];
};

const expectRejected = (project: Record<string, unknown>, pattern: RegExp): void => {
  assert.throws(
    () => validateProjectConfig(project),
    (error: unknown) => {
      assert.ok(error instanceof ConfigValidationError, `expected ConfigValidationError, got ${String(error)}`);
      assert.match(error.message, pattern);
      return true;
    },
  );
};

test('M1: every built-in renderer whitelist is a subset of the shared scene params', () => {
  for (const [renderer, keys] of Object.entries(SHOT_PARAM_KEYS)) {
    for (const key of keys) {
      assert.ok(
        ALL_SHOT_PARAM_KEYS.includes(key),
        `${renderer} declares ${key}, which is not a SceneParams key`,
      );
    }
    assert.deepEqual(
      shotParamKeysFor(renderer),
      SHOT_PARAM_KEYS[renderer],
      `${renderer} must use its own whitelist`,
    );
  }
});

test('M1: media renderers only accept the keys they read', () => {
  assert.deepEqual(unsupportedShotParamKeys({background: '#000000', accent: '#ffffff'}, 'video'), [
    'accent',
  ]);
  assert.deepEqual(
    unsupportedShotParamKeys({background: '#000000', secondary: '#ffffff', motion: 1}, 'hybrid'),
    ['motion', 'secondary'],
  );
  assert.deepEqual(
    unsupportedShotParamKeys({background: '#000000', accent: '#ffffff'}, 'parallax-2p5d'),
    ['accent'],
  );
  assert.deepEqual(unsupportedShotParamKeys({background: '#000000', bars: 4}, 'pixel-canvas'), []);
  assert.deepEqual(
    unsupportedShotParamKeys({background: '#000000', bars: 4}, 'layered-canvas'),
    ['bars'],
  );
});

test('M1: a declared project module may use the full scene params set', () => {
  const project = exampleProject('synthetic-module-layered-demo');
  const shot = firstShot(project);
  assert.ok(String(shot.renderer).startsWith('project:'));
  shot.params = {
    background: '#071018',
    accent: '#2EC4B6',
    secondary: '#FF9F1C',
    assetId: 'BG-01',
    label: 'aurora pass',
    motion: 1.2,
  };
  assert.doesNotThrow(() => validateProjectConfig(project));
  assert.deepEqual(unsupportedShotParamKeys(shot.params as Record<string, unknown>, String(shot.renderer)), []);
});

test('M1: a misspelled shot param is rejected with the renderer name instead of being dropped', () => {
  const project = exampleProject('synthetic-pixel-demo');
  const shot = firstShot(project);
  assert.equal(shot.renderer, 'pixel-canvas');
  shot.params = {...(shot.params as Record<string, unknown>), backgroud: '#0B1B2B'};
  expectRejected(project, /chapters\[0\]\.shots\[0\]\.params contains unsupported key backgroud for renderer pixel-canvas/);
});

test('M1: a key from another renderer is rejected, not silently ignored', () => {
  const project = exampleProject('synthetic-layered-demo');
  const shot = firstShot(project);
  assert.equal(shot.renderer, 'layered-canvas');
  shot.params = {...(shot.params as Record<string, unknown>), bars: 6};
  expectRejected(project, /unsupported key bars for renderer layered-canvas/);
});

test('M1: module-only parameters must not be smuggled into shot.params', () => {
  const project = exampleProject('synthetic-module-layered-demo');
  const shot = firstShot(project);
  shot.params = {...(shot.params as Record<string, unknown>), intensity: 0.7};
  expectRejected(project, /unsupported key intensity for renderer project:aurora/);
});
