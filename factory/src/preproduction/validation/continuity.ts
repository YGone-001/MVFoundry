import type {ContinuityDocument, ContinuityEntry, ContinuityFinding} from '../types';
import {CONTINUITY_SCHEMA_VERSION} from '../types';
import {CONTINUITY_KINDS, approval, array, assertKeys, fail, integer, number, oneOf, record, text, textArray, uniqueIds, type PreproductionContext} from './primitives';


const validateContinuityEntry = (
  value: unknown,
  index: number,
  context: PreproductionContext,
): ContinuityEntry => {
  const field = `continuity.entries[${index}]`;
  const entry = record(value, field);
  assertKeys(
    entry,
    [
      'id',
      'identity',
      'kind',
      'description',
      'shotIds',
      'referenceAssetId',
      'attributes',
      'constraints',
      'exclusions',
      'approval',
      'revision',
      'supersedes',
    ],
    field,
  );
  const kind = oneOf(entry.kind, CONTINUITY_KINDS, `${field}.kind`);
  const attributesValue = entry.attributes === undefined ? {} : record(entry.attributes, `${field}.attributes`);
  const attributeKeys = Object.keys(attributesValue);
  if (attributeKeys.length > 32) fail(`${field}.attributes must contain at most 32 entries`);
  const attributes: Record<string, string> = {};
  for (const key of attributeKeys) {
    attributes[key] = text(attributesValue[key], `${field}.attributes.${key}`);
  }
  const referenceAssetId =
    entry.referenceAssetId === null || entry.referenceAssetId === undefined
      ? null
      : text(entry.referenceAssetId, `${field}.referenceAssetId`);
  if (referenceAssetId !== null) {
    const asset = context.assets.find((candidate) => candidate.id === referenceAssetId);
    if (!asset) fail(`${field}.referenceAssetId references unknown asset ${referenceAssetId}`);
    if (asset.approval !== 'approved') {
      fail(`${field}.referenceAssetId references unapproved asset ${referenceAssetId}`);
    }
    if (!['image', 'layer', 'video'].includes(asset.kind)) {
      fail(`${field}.referenceAssetId must reference an image, layer or video asset`);
    }
  }
  return {
    id: text(entry.id, `${field}.id`),
    identity: text(entry.identity, `${field}.identity`),
    kind,
    description: text(entry.description, `${field}.description`),
    shotIds: textArray(entry.shotIds, `${field}.shotIds`, 256),
    referenceAssetId,
    attributes,
    constraints: textArray(entry.constraints, `${field}.constraints`),
    exclusions: textArray(entry.exclusions, `${field}.exclusions`),
    approval: approval(entry.approval, `${field}.approval`),
    revision: integer(entry.revision, `${field}.revision`, 1),
    supersedes:
      entry.supersedes === null || entry.supersedes === undefined
        ? null
        : text(entry.supersedes, `${field}.supersedes`),
  };
};

export const validateContinuity = (
  raw: unknown,
  context: PreproductionContext,
): ContinuityDocument => {
  const document = record(raw, 'continuity');
  assertKeys(document, ['schemaVersion', 'projectId', 'revision', 'entries'], 'continuity');
  if (document.schemaVersion !== CONTINUITY_SCHEMA_VERSION) {
    fail(`continuity.schemaVersion must be ${CONTINUITY_SCHEMA_VERSION}`);
  }
  if (text(document.projectId, 'continuity.projectId') !== context.projectId) {
    fail(`continuity.projectId must be ${context.projectId}`);
  }
  const revision = integer(document.revision, 'continuity.revision', 1);
  const rawEntries = array(document.entries, 'continuity.entries');
  if (rawEntries.length > 256) fail('continuity.entries must contain at most 256 entries');
  const entries = rawEntries.map((entry, index) => validateContinuityEntry(entry, index, context));
  uniqueIds(entries, 'continuity.entries');

  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  for (const entry of entries) {
    if (entry.supersedes === null) continue;
    const previous = byId.get(entry.supersedes);
    if (!previous) fail(`continuity entry ${entry.id} supersedes unknown entry ${entry.supersedes}`);
    if (previous.identity !== entry.identity || previous.kind !== entry.kind) {
      fail(`continuity entry ${entry.id} may only supersede the same identity and kind`);
    }
    if (previous.revision >= entry.revision) {
      fail(`continuity entry ${entry.id} must supersede an earlier revision only`);
    }
    if (entry.approval === 'approved' && previous.approval !== 'approved') {
      fail(
        `continuity entry ${entry.id} records an appearance change over an unapproved reference; approve ${previous.id} or replace it explicitly`,
      );
    }
  }

  // Two approved descriptions of the same identity are contradictory unless one
  // explicitly supersedes the other, which is how an intentional appearance
  // change is recorded and approved.
  const approvedEntries = entries.filter((entry) => entry.approval === 'approved');
  for (const [index, left] of approvedEntries.entries()) {
    for (const right of approvedEntries.slice(index + 1)) {
      if (left.identity !== right.identity || left.kind !== right.kind) continue;
      if (left.supersedes === right.id || right.supersedes === left.id) continue;
      fail(
        `continuity identity "${left.identity}" has contradictory approved entries ${left.id} and ${right.id}; ` +
          'record an explicit superseding entry to approve an appearance change',
      );
    }
  }
  return {schemaVersion: CONTINUITY_SCHEMA_VERSION, projectId: context.projectId, revision, entries};
};

const NEEDS_REFERENCE_ASSET: readonly ContinuityEntry['kind'][] = [
  'character',
  'location',
  'appearance',
  'prop',
];

/**
 * Declarative continuity checking only. It compares explicit references; it
 * never inspects pixels, faces or image similarity.
 */
export const checkContinuityUsage = (
  document: ContinuityDocument,
  shots: Array<{id: string; continuityIds: string[]}>,
): ContinuityFinding[] => {
  const findings: ContinuityFinding[] = [];
  const byId = new Map(document.entries.map((entry) => [entry.id, entry]));
  const referenced = new Map<string, string[]>();
  for (const shot of shots) {
    for (const id of shot.continuityIds) {
      const list = referenced.get(id) ?? [];
      list.push(shot.id);
      referenced.set(id, list);
      const entry = byId.get(id);
      if (!entry) {
        findings.push({
          code: 'unknown-reference',
          continuityId: id,
          shotIds: [shot.id],
          message: `shot ${shot.id} references unknown continuity entry ${id}`,
        });
        continue;
      }
      if (entry.approval !== 'approved') {
        findings.push({
          code: 'unapproved-reference',
          continuityId: id,
          shotIds: [shot.id],
          message: `shot ${shot.id} references unapproved continuity entry ${id} (${entry.approval})`,
        });
      }
    }
  }
  for (const entry of document.entries) {
    const actual = referenced.get(entry.id) ?? [];
    const declared = entry.shotIds;
    const same =
      actual.length === declared.length && [...actual].sort().join('|') === [...declared].sort().join('|');
    if (!same) {
      findings.push({
        code: 'shot-declaration-mismatch',
        continuityId: entry.id,
        shotIds: [...new Set([...declared, ...actual])],
        message:
          `continuity entry ${entry.id} declares shots [${declared.join(', ')}] ` +
          `but the storyboard references it from [${actual.join(', ')}]`,
      });
    }
    if (entry.approval === 'approved' && entry.referenceAssetId === null && NEEDS_REFERENCE_ASSET.includes(entry.kind)) {
      findings.push({
        code: 'missing-reference-asset',
        continuityId: entry.id,
        shotIds: actual,
        message: `continuity entry ${entry.id} (${entry.kind}) has no approved reference asset`,
      });
    }
  }
  return findings;
};

export const FATAL_CONTINUITY_CODES: readonly ContinuityFinding['code'][] = [
  'unknown-reference',
  'unapproved-reference',
  'shot-declaration-mismatch',
];
