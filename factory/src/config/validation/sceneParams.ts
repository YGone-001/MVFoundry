import {shotParamKeysFor, unsupportedShotParamKeys} from '../../scenes/shotParams';
import type {SceneModuleParams, SceneParams} from '../types';
import {boolean, fail, integer, number, optionalText, record} from './primitives';


export const validateParams = (value: unknown, field: string, renderer: string): SceneParams => {
  const params = record(value, field);
  const unsupported = unsupportedShotParamKeys(params, renderer);
  if (unsupported.length > 0) {
    const allowed = shotParamKeysFor(renderer);
    fail(
      `${field} contains unsupported key ${unsupported[0]} for renderer ${renderer}` +
        (allowed.length > 0
          ? `; allowed keys: ${allowed.join(', ')}`
          : '; this renderer reads no shot params'),
    );
  }
  const result: SceneParams = {};
  result.background = optionalText(params.background, `${field}.background`);
  result.accent = optionalText(params.accent, `${field}.accent`);
  result.secondary = optionalText(params.secondary, `${field}.secondary`);
  result.label = optionalText(params.label, `${field}.label`);
  result.assetId = optionalText(params.assetId, `${field}.assetId`);
  if (params.bars !== undefined) result.bars = integer(params.bars, `${field}.bars`, 1);
  if (params.motion !== undefined) result.motion = number(params.motion, `${field}.motion`);
  const unit = (name: 'washTop' | 'washBottom' | 'overlayOpacity' | 'lineOpacity' | 'grainOpacity'): void => {
    const raw = params[name];
    if (raw === undefined) return;
    const parsed = number(raw, `${field}.${name}`);
    if (!(parsed >= 0 && parsed <= 1)) {
      fail(`${field}.${name} must be between 0 and 1, received ${parsed}`);
    }
    result[name] = parsed;
  };
  unit('washTop');
  unit('washBottom');
  unit('overlayOpacity');
  unit('lineOpacity');
  unit('grainOpacity');
  return result;
};

const MODULE_PARAM_KEY = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;

export const validateModuleParams = (
  value: unknown,
  field: string,
): SceneModuleParams | undefined => {
  if (value === undefined) return undefined;
  const params = record(value, field);
  const keys = Object.keys(params);
  if (keys.length > 32) fail(`${field} must contain at most 32 keys`);
  const result: SceneModuleParams = {};
  for (const key of keys.sort()) {
    if (!MODULE_PARAM_KEY.test(key)) fail(`${field}.${key} is not a valid parameter name`);
    const item = params[key];
    if (typeof item === 'string') {
      if (item.length > 1000) fail(`${field}.${key} string is too long`);
      result[key] = item;
    } else if (typeof item === 'number') {
      if (!Number.isFinite(item)) fail(`${field}.${key} must be finite`);
      result[key] = item;
    } else if (typeof item === 'boolean') {
      result[key] = item;
    } else {
      fail(`${field}.${key} must be a string, finite number or boolean`);
    }
  }
  return result;
};
