import type {ProjectAssetKind} from '../../config/types';
import type {
  AssetFidelityTier,
  AssetIntakeDocument,
  AssetIntakeRecord,
  AssetIntakeReview,
  AssetRequirement,
} from '../types';
import {ASSET_INTAKE_SCHEMA_VERSION} from '../types';
import {array, assertKeys, boolean, fail, integer, number, oneOf, record, text} from './primitives';


export const requirementIds = (requirements: readonly AssetRequirement[]): Set<string> =>
  new Set(requirements.map((requirement) => requirement.id));

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const INTAKE_REVIEWS: readonly AssetIntakeReview[] = ['pending', 'in-review', 'approved', 'rejected'];
export const FIDELITY_TIERS: readonly AssetFidelityTier[] = ['placeholder', 'concept', 'production'];
const PROJECT_ASSET_KINDS: readonly ProjectAssetKind[] = ['image', 'video', 'layer', 'audio-reference'];
const INTAKE_PROBED: readonly AssetIntakeRecord['technical']['probed'][] = [
  'video',
  'layer',
  'image',
  'audio',
  'unprobed',
];

const validateIntakeTechnical = (value: unknown, field: string): AssetIntakeRecord['technical'] => {
  const technical = record(value, field);
  assertKeys(
    technical,
    ['probed', 'width', 'height', 'durationSeconds', 'fps', 'hasAlpha', 'codec'],
    field,
  );
  const nullablePositive = (raw: unknown, name: string): number | null => {
    if (raw === null || raw === undefined) return null;
    const parsed = number(raw, `${field}.${name}`);
    if (parsed < 0) fail(`${field}.${name} must be non-negative`);
    return parsed;
  };
  const nullableText = (raw: unknown, name: string): string | null =>
    raw === null || raw === undefined ? null : text(raw, `${field}.${name}`);
  const nullableBoolean = (raw: unknown, name: string): boolean | null =>
    raw === null || raw === undefined ? null : boolean(raw, `${field}.${name}`);
  return {
    probed: oneOf(technical.probed, INTAKE_PROBED, `${field}.probed`),
    width: nullablePositive(technical.width, 'width'),
    height: nullablePositive(technical.height, 'height'),
    durationSeconds: nullablePositive(technical.durationSeconds, 'durationSeconds'),
    fps: nullablePositive(technical.fps, 'fps'),
    hasAlpha: nullableBoolean(technical.hasAlpha, 'hasAlpha'),
    codec: nullableText(technical.codec, 'codec'),
  };
};

const validateIntakePath = (value: unknown, field: string): string => {
  const raw = text(value, field);
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw) || raw.startsWith('\\\\')) {
    fail(`${field} must be project-relative, not absolute`);
  }
  if (raw.split(/[\\/]/).includes('..')) fail(`${field} must not traverse outside the project`);
  if (raw.includes('\\')) fail(`${field} must use forward slashes`);
  return raw;
};

/**
 * Structural validation of recorded local asset intake. Byte verification and
 * media probing happen when a record is created and again at compilation; this
 * only guarantees the document is well formed and bound to real requirements.
 */
export const validateAssetIntake = (
  raw: unknown,
  context: {projectId: string; requirements: readonly AssetRequirement[]},
): AssetIntakeDocument => {
  const document = record(raw, 'assetIntake');
  assertKeys(document, ['schemaVersion', 'projectId', 'records'], 'assetIntake');
  if (document.schemaVersion !== ASSET_INTAKE_SCHEMA_VERSION) {
    fail(`assetIntake.schemaVersion must be ${ASSET_INTAKE_SCHEMA_VERSION}`);
  }
  if (text(document.projectId, 'assetIntake.projectId') !== context.projectId) {
    fail(`assetIntake.projectId must be ${context.projectId}`);
  }
  const rawRecords = array(document.records, 'assetIntake.records');
  if (rawRecords.length > 256) fail('assetIntake.records must contain at most 256 entries');
  const known = requirementIds(context.requirements);
  const seen = new Set<string>();
  const records = rawRecords.map((value, index) => {
    const field = `assetIntake.records[${index}]`;
    const recordValue = record(value, field);
    assertKeys(
      recordValue,
      [
        'requirementId',
        'assetId',
        'kind',
        'path',
        'sha256',
        'fileSizeBytes',
        'fingerprint',
        'provenance',
        'rights',
        'review',
        'reviewNotes',
        'recordedAtStoryboardRevision',
        'fidelityTier',
        'technical',
      ],
      field,
    );
    const requirementId = text(recordValue.requirementId, `${field}.requirementId`);
    if (!known.has(requirementId)) fail(`${field}.requirementId ${requirementId} is not a project requirement`);
    if (seen.has(requirementId)) fail(`${field}.requirementId ${requirementId} already has an intake record`);
    seen.add(requirementId);
    const sha256 = text(recordValue.sha256, `${field}.sha256`);
    if (!SHA256_PATTERN.test(sha256)) fail(`${field}.sha256 must be 64 lowercase hex characters`);
    const review = oneOf(recordValue.review, INTAKE_REVIEWS, `${field}.review`);
    return {
      requirementId,
      assetId: text(recordValue.assetId, `${field}.assetId`),
      kind: oneOf(recordValue.kind, PROJECT_ASSET_KINDS, `${field}.kind`),
      path: validateIntakePath(recordValue.path, `${field}.path`),
      sha256,
      fileSizeBytes: integer(recordValue.fileSizeBytes, `${field}.fileSizeBytes`, 1),
      fingerprint: text(recordValue.fingerprint, `${field}.fingerprint`),
      provenance: text(recordValue.provenance, `${field}.provenance`),
      rights: text(recordValue.rights, `${field}.rights`),
      review,
      reviewNotes:
        recordValue.reviewNotes === null || recordValue.reviewNotes === undefined
          ? null
          : text(recordValue.reviewNotes, `${field}.reviewNotes`),
      recordedAtStoryboardRevision: integer(
        recordValue.recordedAtStoryboardRevision,
        `${field}.recordedAtStoryboardRevision`,
        1,
      ),
      // Older intake documents predate the field; an absent key means "not
      // declared", which is different from a declared tier nobody reviewed.
      fidelityTier:
        recordValue.fidelityTier === undefined || recordValue.fidelityTier === null
          ? null
          : oneOf(recordValue.fidelityTier, FIDELITY_TIERS, `${field}.fidelityTier`),
      technical: validateIntakeTechnical(recordValue.technical, `${field}.technical`),
    } satisfies AssetIntakeRecord;
  });
  return {schemaVersion: ASSET_INTAKE_SCHEMA_VERSION, projectId: context.projectId, records};
};
