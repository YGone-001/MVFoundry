import assert from 'node:assert/strict';
import test from 'node:test';
import {describeFidelity, summarizeFidelity} from '../src/preproduction/fidelity';
import {validateAssetIntake} from '../src/preproduction/validation/intake';
import type {AssetFidelityTier, AssetRequirement} from '../src/preproduction/types';

const requirement = (id: string): AssetRequirement => ({id}) as unknown as AssetRequirement;

const record = (overrides: Record<string, unknown> = {}) => ({
  requirementId: 'REQ-1',
  assetId: 'IMG-1',
  kind: 'image',
  path: 'assets/images/one.png',
  sha256: 'a'.repeat(64),
  fileSizeBytes: 1024,
  fingerprint: 'fingerprint-1',
  provenance: 'synthetic fixture',
  rights: 'synthetic fixture',
  review: 'approved',
  reviewNotes: 'Reviewed for the test.',
  recordedAtStoryboardRevision: 1,
  technical: {
    probed: 'image',
    width: 320,
    height: 180,
    durationSeconds: null,
    fps: null,
    hasAlpha: false,
    codec: 'png',
  },
  ...overrides,
});

const validate = (records: Array<Record<string, unknown>>, ids: string[] = ['REQ-1']) =>
  validateAssetIntake(
    {schemaVersion: 1, projectId: 'fidelity-demo', records},
    {projectId: 'fidelity-demo', requirements: ids.map(requirement)},
  );

test('fidelity: an intake record may declare any of the three tiers', () => {
  for (const tier of ['placeholder', 'concept', 'production'] as AssetFidelityTier[]) {
    const document = validate([record({fidelityTier: tier})]);
    assert.equal(document.records[0].fidelityTier, tier);
  }
});

test('fidelity: an absent tier stays undeclared instead of defaulting', () => {
  const document = validate([record()]);
  assert.equal(document.records[0].fidelityTier, null);
  const explicitNull = validate([record({fidelityTier: null})]);
  assert.equal(explicitNull.records[0].fidelityTier, null);
});

test('fidelity: an unknown tier is refused with the allowed values', () => {
  assert.throws(
    () => validate([record({fidelityTier: 'final'})]),
    /fidelityTier must be one of: placeholder, concept, production/,
  );
});

test('fidelity: counts only approved records and lists unfulfilled requirements', () => {
  const summary = summarizeFidelity({
    requirements: [requirement('REQ-1'), requirement('REQ-2'), requirement('REQ-3')],
    intake: validate([
      record({fidelityTier: 'production'}),
      record({requirementId: 'REQ-2', assetId: 'IMG-2', fidelityTier: 'concept'}),
    ], ['REQ-1', 'REQ-2']).records,
  });

  assert.deepEqual(summary.counts, {placeholder: 0, concept: 1, production: 1, undeclared: 0});
  assert.deepEqual(summary.unfulfilled, ['REQ-3']);
  assert.equal(summary.readyForMaster, true);
  assert.equal(summary.blockers.length, 0);
});

test('fidelity: a declared placeholder blocks a master render', () => {
  const summary = summarizeFidelity({
    requirements: [requirement('REQ-1')],
    intake: [validate([record({fidelityTier: 'placeholder'})]).records[0]],
  });

  assert.equal(summary.readyForMaster, false);
  assert.equal(summary.blockers.length, 1);
  assert.equal(summary.blockers[0].code, 'PLACEHOLDER_ASSET');
  assert.match(summary.blockers[0].message, /declared placeholder/);
  assert.equal(describeFidelity(summary), '1 placeholder');
});

test('fidelity: an undeclared tier is reported without blocking', () => {
  const summary = summarizeFidelity({
    requirements: [requirement('REQ-1')],
    intake: [validate([record()]).records[0]],
  });

  assert.equal(summary.readyForMaster, true);
  assert.equal(summary.warnings.length, 1);
  assert.equal(summary.warnings[0].code, 'FIDELITY_UNDECLARED');
  assert.equal(describeFidelity(summary), '1 undeclared');
});

test('fidelity: a pending record is unfulfilled, not counted as art', () => {
  const summary = summarizeFidelity({
    requirements: [requirement('REQ-1')],
    intake: [validate([record({review: 'pending', fidelityTier: 'production'})]).records[0]],
  });

  assert.deepEqual(summary.counts, {placeholder: 0, concept: 0, production: 0, undeclared: 0});
  assert.deepEqual(summary.unfulfilled, ['REQ-1']);
  assert.equal(describeFidelity(summary), 'No approved assets yet');
});
