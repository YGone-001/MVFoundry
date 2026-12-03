import assert from 'node:assert/strict';
import test from 'node:test';
import {movementVocabulary} from '../src/preproduction/director';
import {getStyleProfile, STYLE_IDS} from '../src/style/catalog';

test('M1: without a selected style the director keeps the legacy generic movement list', () => {
  const generic = movementVocabulary(undefined);
  assert.deepEqual(generic, ['slow push in', 'lateral drift', 'locked frame', 'gentle pull back']);
  assert.ok(!generic.includes('handheld follow'), 'handheld follow must not be injected blindly');
});

test('M1: an unknown style falls back instead of inventing vocabulary', () => {
  assert.deepEqual(movementVocabulary('not-a-style'), movementVocabulary(undefined));
});

test('M1: a selected style drives movement from its own camera and motion vocabulary', () => {
  for (const styleId of STYLE_IDS) {
    const profile = getStyleProfile(styleId);
    assert.ok(profile, styleId);
    const vocabulary = movementVocabulary(styleId);
    const declared = [...profile.motion, ...profile.camera];
    assert.ok(vocabulary.length > 0, `${styleId} produced an empty movement vocabulary`);
    for (const entry of vocabulary) {
      assert.ok(
        declared.includes(entry),
        `${styleId} movement "${entry}" is not declared by the style profile`,
      );
    }
  }
});

test('M1: a style that forbids physical camera moves no longer receives a handheld follow', () => {
  const vocabulary = movementVocabulary('anime-motion-comic');
  assert.ok(vocabulary.includes('cuts are panel transitions, not physical camera moves'));
  assert.ok(!vocabulary.includes('handheld follow'));
});
