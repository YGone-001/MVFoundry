import {assertApprovedAssetKind} from './assets';
import type {HybridLayerConfig, HybridOverlayConfig, ProjectAsset, VideoSourceConfig} from '../types';
import {HEX_COLOR, MEDIA_FITS, assertKeys, boolean, fail, integer, number, oneOf, optionalNumber, optionalText, record, text} from './primitives';


export const validateVideoSource = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  fps: number,
  extraKeys: readonly string[] = [],
): VideoSourceConfig => {
  const source = record(value, field);
  assertKeys(
    source,
    [
      'assetId',
      'sourceStartSeconds',
      'fit',
      'endBehavior',
      'muted',
      'positionX',
      'positionY',
      'scale',
      ...extraKeys,
    ],
    field,
  );
  const assetId = text(source.assetId, `${field}.assetId`);
  assertApprovedAssetKind(assetById, assetId, 'video', `${field}.assetId`);
  const sourceStartSeconds = number(source.sourceStartSeconds, `${field}.sourceStartSeconds`);
  if (sourceStartSeconds < 0) fail(`${field}.sourceStartSeconds must be non-negative`);
  const alignedFrame = sourceStartSeconds * fps;
  if (Math.abs(alignedFrame - Math.round(alignedFrame)) > 1e-6) {
    fail(
      `${field}.sourceStartSeconds must align to an output-frame boundary at ${fps}fps (received ${sourceStartSeconds})`,
    );
  }
  const fit = oneOf(source.fit === undefined ? 'cover' : source.fit, MEDIA_FITS, `${field}.fit`);
  const endBehavior = oneOf(
    source.endBehavior === undefined ? 'reject' : source.endBehavior,
    ['reject'] as const,
    `${field}.endBehavior`,
  );
  const muted = source.muted === undefined ? true : boolean(source.muted, `${field}.muted`);
  if (!muted) fail(`${field}.muted must be true; the project audio mix is the only final audio authority`);
  const positionX = optionalNumber(source.positionX, `${field}.positionX`, 0);
  const positionY = optionalNumber(source.positionY, `${field}.positionY`, 0);
  const scale = optionalNumber(source.scale, `${field}.scale`, 1);
  if (!(scale > 0) || scale > 20) fail(`${field}.scale must be greater than 0 and at most 20`);
  return {
    assetId,
    sourceStartSeconds,
    fit,
    endBehavior,
    muted: true,
    positionX,
    positionY,
    scale,
  };
};

export const validateHybridLayer = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  shotLength: number,
): HybridLayerConfig => {
  const layer = record(value, field);
  assertKeys(
    layer,
    [
      'assetId',
      'order',
      'opacity',
      'fit',
      'positionX',
      'positionY',
      'scale',
      'visibleFromFrame',
      'visibleToFrame',
    ],
    field,
  );
  const assetId = text(layer.assetId, `${field}.assetId`);
  assertApprovedAssetKind(assetById, assetId, 'layer', `${field}.assetId`);
  const order = integer(layer.order, `${field}.order`, 0);
  if (order > 31) fail(`${field}.order must be at most 31`);
  const opacity = optionalNumber(layer.opacity, `${field}.opacity`, 1);
  if (opacity < 0 || opacity > 1) fail(`${field}.opacity must be in [0, 1]`);
  const fit = oneOf(layer.fit === undefined ? 'cover' : layer.fit, MEDIA_FITS, `${field}.fit`);
  const positionX = optionalNumber(layer.positionX, `${field}.positionX`, 0);
  const positionY = optionalNumber(layer.positionY, `${field}.positionY`, 0);
  const scale = optionalNumber(layer.scale, `${field}.scale`, 1);
  if (!(scale > 0) || scale > 20) fail(`${field}.scale must be greater than 0 and at most 20`);
  const visibleFromFrame = integer(layer.visibleFromFrame ?? 0, `${field}.visibleFromFrame`, 0);
  const visibleToFrame = integer(
    layer.visibleToFrame ?? shotLength,
    `${field}.visibleToFrame`,
    0,
  );
  if (visibleFromFrame >= visibleToFrame) fail(`${field} visibility range must be non-empty`);
  if (visibleToFrame > shotLength) {
    fail(`${field}.visibleToFrame exceeds the shot-local duration ${shotLength}`);
  }
  return {
    assetId,
    order,
    opacity,
    fit,
    positionX,
    positionY,
    scale,
    visibleFromFrame,
    visibleToFrame,
  };
};

export const validateOverlay = (value: unknown, field: string): HybridOverlayConfig => {
  const overlay = record(value, field);
  assertKeys(overlay, ['kind', 'intensity', 'color'], field);
  const kind = oneOf(overlay.kind, ['rain', 'orbits', 'scan'] as const, `${field}.kind`);
  const intensity = optionalNumber(overlay.intensity, `${field}.intensity`, 0.5);
  if (intensity < 0 || intensity > 1) fail(`${field}.intensity must be in [0, 1]`);
  const color = optionalText(overlay.color, `${field}.color`);
  return {kind, intensity, color};
};

export const color = (value: unknown, field: string): string => {
  const parsed = text(value, field);
  if (!HEX_COLOR.test(parsed)) fail(`${field} must be a #rrggbb colour`);
  return parsed.toLowerCase();
};
