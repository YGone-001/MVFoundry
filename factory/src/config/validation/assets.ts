import type {ProjectAsset} from '../types';
import {APPROVALS, ASSET_KINDS, SHA256_PATTERN, fail, number, oneOf, record, relativePath, text} from './primitives';


export const validateAsset = (value: unknown, index: number): ProjectAsset => {
  const asset = record(value, `assets[${index}]`);
  const id = text(asset.id, `assets[${index}].id`);
  const kind = oneOf(asset.kind, ASSET_KINDS, `assets[${index}].kind`);
  const path = relativePath(asset.path, `assets[${index}].path`);
  const sha256 = text(asset.sha256, `assets[${index}].sha256`);
  if (!SHA256_PATTERN.test(sha256)) fail(`assets[${index}].sha256 must be lowercase hex`);
  return {
    id,
    kind,
    path,
    sha256,
    source: text(asset.source, `assets[${index}].source`),
    rights: text(asset.rights, `assets[${index}].rights`),
    approval: oneOf(asset.approval, APPROVALS, `assets[${index}].approval`),
  };
};

export const assertApprovedAssetKind = (
  assetById: ReadonlyMap<string, ProjectAsset>,
  assetId: string,
  kind: ProjectAsset['kind'],
  field: string,
): ProjectAsset => {
  const asset = assetById.get(assetId);
  if (!asset) fail(`${field} references unknown asset ${assetId}`);
  if (asset.approval !== 'approved') {
    fail(`${field} references asset ${assetId} with approval ${asset.approval}`);
  }
  if (asset.kind !== kind) {
    fail(`${field} requires asset kind ${kind}, received ${asset.kind}`);
  }
  return asset;
};
