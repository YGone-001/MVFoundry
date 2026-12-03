import {PreproductionError} from '../../errors';
import {createSchema} from '../../shared/schema';
import type {ProjectAsset} from '../../config/types';
import type {ApprovalStatus, BeatGridInterpretation, SectionAnnotation} from '../types';


export const MEDIA_FITS: readonly ['contain', 'cover'] = ['contain', 'cover'];
export const CONTINUITY_KINDS = [
  'character',
  'location',
  'appearance',
  'prop',
  'style',
  'palette',
  'lighting',
  'camera',
] as const;

export type PreproductionContext = {
  projectId: string;
  fps: number;
  durationInFrames: number;
  width: number;
  height: number;
  assets: ProjectAsset[];
  rendererKinds: ReadonlySet<string>;
  sections?: SectionAnnotation[];
  /** Selected visual style, when the project declares one. */
  styleId?: string;
  /** Scene module ids that explicitly declare the selected style. */
  styleModuleIds?: ReadonlySet<string>;
};

export const APPROVALS: readonly ApprovalStatus[] = ['draft', 'proposed', 'approved', 'rejected'];
export const BEAT_INTERPRETATIONS: readonly BeatGridInterpretation[] = ['as-estimated', 'half-tempo'];
export const SOURCE_KINDS = ['user'] as const;
export const NARRATIVE_MODES = ['narrative', 'abstract', 'lyric', 'hybrid'] as const;
export const ASSET_KINDS = ['image', 'video', 'layer', 'scene-module', 'existing-asset'] as const;
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;

export function fail(message: string): never {
  throw new PreproductionError(message);
}

const schema = createSchema(fail, {numberMessage: 'must be finite'});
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
  bounded,
} = schema;

export const textArray = (value: unknown, field: string, maximum = 64): string[] => {
  if (value === undefined) return [];
  const items = array(value, field);
  if (items.length > maximum) fail(`${field} must contain at most ${maximum} entries`);
  return items.map((item, index) => text(item, `${field}[${index}]`));
};

export const approval = (value: unknown, field: string): ApprovalStatus =>
  oneOf(value, APPROVALS, field);

export const userSource = (value: unknown, field: string): 'user' => {
  if (value !== 'user') fail(`${field} must be "user" for manual annotations`);
  return 'user';
};

export const assertFrameTime = (frame: number, timeSeconds: number, fps: number, field: string): void => {
  if (timeSeconds < 0) fail(`${field}.timeSeconds must be non-negative`);
  if (Math.abs(frame / fps - timeSeconds) > 1 / (2 * fps) + 1e-9) {
    fail(`${field} frame/time disagree: ${frame}/${fps} != ${timeSeconds}`);
  }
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
  bounded,
};

export const parseAspectRatio = (value: string): number => {
  const match = value.match(/^(\d+):(\d+)$/);
  if (!match) fail('creativeBrief.aspectRatio must look like W:H');
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!(width > 0) || !(height > 0)) fail('creativeBrief.aspectRatio must be positive');
  return width / height;
};
