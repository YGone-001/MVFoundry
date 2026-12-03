import assert from 'node:assert/strict';
import test from 'node:test';
import {requirementSupportsRenderer} from '../src/preproduction/assetBinding';

test('2.5D intake accepts the plate and layer kinds the planned path produces', () => {
  assert.equal(requirementSupportsRenderer('image', 'parallax-2p5d'), true);
  assert.equal(requirementSupportsRenderer('layer', 'parallax-2p5d'), true);
});

test('2.5D intake refuses kinds the planned path does not produce', () => {
  assert.equal(requirementSupportsRenderer('video', 'parallax-2p5d'), false);
  assert.equal(requirementSupportsRenderer('scene-module', 'parallax-2p5d'), false);
  assert.equal(requirementSupportsRenderer('existing-asset', 'parallax-2p5d'), false);
});

test('existing renderer binding rules are unchanged', () => {
  assert.equal(requirementSupportsRenderer('image', 'layered-canvas'), true);
  assert.equal(requirementSupportsRenderer('layer', 'layered-canvas'), false);
  assert.equal(requirementSupportsRenderer('video', 'video'), true);
  assert.equal(requirementSupportsRenderer('layer', 'video'), false);
  assert.equal(requirementSupportsRenderer('image', 'video'), false);
  assert.equal(requirementSupportsRenderer('video', 'hybrid'), true);
  assert.equal(requirementSupportsRenderer('layer', 'hybrid'), true);
  assert.equal(requirementSupportsRenderer('image', 'hybrid'), false);
});

test('declared project modules accept image plates and RGBA layers', () => {
  for (const renderer of ['project:aurora', 'project:style-gallery', 'project:a-b_c']) {
    assert.equal(requirementSupportsRenderer('image', renderer), true, renderer);
    assert.equal(requirementSupportsRenderer('layer', renderer), true, renderer);
    assert.equal(requirementSupportsRenderer('video', renderer), false, renderer);
    assert.equal(requirementSupportsRenderer('scene-module', renderer), false, renderer);
    assert.equal(requirementSupportsRenderer('existing-asset', renderer), false, renderer);
  }
});

test('unknown renderers are refused instead of inferring a binding', () => {
  for (const renderer of ['pixel-canvas', 'svg', 'html', 'three', '']) {
    assert.equal(requirementSupportsRenderer('image', renderer), false, renderer);
    assert.equal(requirementSupportsRenderer('layer', renderer), false, renderer);
    assert.equal(requirementSupportsRenderer('video', renderer), false, renderer);
  }
});