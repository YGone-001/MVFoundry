import {ConfigValidationError} from '../../errors';
import {createSchema} from '../../shared/schema';
import {MEDIA_RENDERER_KINDS} from '../../style/catalog';
import type {AssetApproval, AudioFormat, AudioTrackRole, CueSource, MediaFit, NarrativeMode, ParallaxLayerRole, ProjectAssetKind} from '../types';


export const NARRATIVE_MODES: readonly NarrativeMode[] = ['narrative', 'abstract', 'lyric', 'hybrid'];
export const CUE_SOURCES: readonly CueSource[] = ['measured', 'estimated', 'synthetic'];
export const ASSET_KINDS: readonly ProjectAssetKind[] = ['image', 'video', 'layer', 'audio-reference', 'font'];
export const APPROVALS: readonly AssetApproval[] = ['approved', 'pending', 'rejected', 'not_present'];
export const AUDIO_FORMATS: readonly AudioFormat[] = ['wav-pcm', 'mp3', 'flac', 'm4a-aac'];
export const AUDIO_ROLES: readonly AudioTrackRole[] = ['sfx', 'voiceover', 'ambience'];
export const MEDIA_FITS: readonly MediaFit[] = ['contain', 'cover'];
export const MEDIA_RENDERERS = new Set<string>([...MEDIA_RENDERER_KINDS]);
export const PARALLAX_ROLES: readonly ParallaxLayerRole[] = ['midground', 'subject', 'foreground'];
export const HEX_COLOR = /^#[0-9a-f]{6}$/i;
export const PROJECT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
export const SHA256_PATTERN = /^[a-f0-9]{64}$/;

export function fail(message: string): never {
  throw new ConfigValidationError(message);
}

const schema = createSchema(fail, {numberMessage: 'must be a finite number'});
const {
  record,
  text,
  optionalText,
  integer,
  number,
  boolean,
  array,
  oneOf,
  assertKeys,
  uniqueIds,
  numberInRange,
  optionalNumberInRange,
  optionalNumber,
} = schema;

export const relativePath = (value: unknown, field: string): string => {
  const result = text(value, field);
  if (/^[a-zA-Z]:[\\/]/.test(result) || result.startsWith('/') || result.startsWith('\\')) {
    fail(`${field} must be a project-relative path`);
  }
  const segments = result.split(/[\\/]+/);
  if (segments.includes('..')) fail(`${field} must not contain parent traversal`);
  return result;
};

export {
  record,
  text,
  optionalText,
  integer,
  number,
  boolean,
  array,
  oneOf,
  assertKeys,
  uniqueIds,
  numberInRange,
  optionalNumberInRange,
  optionalNumber,
};
