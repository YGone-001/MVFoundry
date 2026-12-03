import assert from 'node:assert/strict';
import test from 'node:test';
import {formatFrameRange, parseFrameRange} from '../src/shared/frameRange';

test('M3: half-open frame ranges are the canonical form', () => {
  assert.deepEqual(parseFrameRange('0:24'), {start: 0, end: 24, legacy: false});
  assert.deepEqual(parseFrameRange(' 120:168 '), {start: 120, end: 168, legacy: false});
  assert.equal(formatFrameRange({start: 120, end: 168}), '120:168');
});

test('M3: the legacy inclusive form keeps its meaning and is reported as legacy', () => {
  assert.deepEqual(parseFrameRange('0-23'), {start: 0, end: 24, legacy: true});
  assert.deepEqual(parseFrameRange('24-40'), {start: 24, end: 41, legacy: true});
});

test('M3: invalid ranges fail closed with a reason', () => {
  assert.match(parseFrameRange('0-').error ?? '', /expected start:end/);
  assert.match(parseFrameRange('abc').error ?? '', /expected start:end/);
  assert.match(parseFrameRange('24:24').error ?? '', /greater than the start/);
  assert.match(parseFrameRange('10:5').error ?? '', /greater than the start/);
  assert.match(
    parseFrameRange('0:25', {durationInFrames: 24}).error ?? '',
    /exceeds the project duration of 24 frames/,
  );
});

test('M3: a range that ends exactly at the duration is valid', () => {
  assert.deepEqual(parseFrameRange('0:24', {durationInFrames: 24}), {
    start: 0,
    end: 24,
    legacy: false,
  });
});
