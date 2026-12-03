import assert from 'node:assert/strict';
import test from 'node:test';
import {pixelGridForStyle, RETRO_PIXEL_SAMPLING_FPS} from '../src/style/pixelGrid';

test('the pixel style derives its grid from the output instead of a hardcoded canvas', () => {
  assert.deepEqual(pixelGridForStyle('retro-pixel', {width: 1920, height: 1080}), {
    internalWidth: 480,
    internalHeight: 270,
    samplingFps: RETRO_PIXEL_SAMPLING_FPS,
  });
  assert.deepEqual(pixelGridForStyle('retro-pixel', {width: 1280, height: 720}), {
    internalWidth: 320,
    internalHeight: 180,
    samplingFps: 12,
  });
  assert.deepEqual(pixelGridForStyle('retro-pixel', {width: 640, height: 360}), {
    internalWidth: 160,
    internalHeight: 90,
    samplingFps: 12,
  });
});

test('a style without an integer grid returns nothing', () => {
  for (const styleId of ['cinematic-illustration-2p5d', 'ink-watercolor', 'unknown-style']) {
    assert.equal(pixelGridForStyle(styleId, {width: 1920, height: 1080}), null, styleId);
  }
});

test('odd dimensions fall back to the largest exact scale and then to nothing', () => {
  assert.deepEqual(pixelGridForStyle('retro-pixel', {width: 1922, height: 1080}), {
    internalWidth: 961,
    internalHeight: 540,
    samplingFps: 12,
  });
  assert.equal(pixelGridForStyle('retro-pixel', {width: 642, height: 361}), null);
});
