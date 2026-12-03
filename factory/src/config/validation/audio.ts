import {assertApprovedAssetKind} from './assets';
import type {AudioAutomationPoint, AudioTrackConfig, ProjectAsset} from '../types';
import {AUDIO_ROLES, PROJECT_ID_PATTERN, array, assertKeys, boolean, fail, integer, number, oneOf, record, text} from './primitives';


export const validateAudioAutomation = (
  value: unknown,
  field: string,
  trackDurationFrames: number,
): AudioAutomationPoint[] => {
  if (value === undefined) return [];
  const raw = array(value, field);
  if (raw.length > 32) fail(`${field} must contain at most 32 points`);
  const points: AudioAutomationPoint[] = [];
  let previousFrame = -1;
  for (const [index, entry] of raw.entries()) {
    const point = record(entry, `${field}[${index}]`);
    assertKeys(point, ['frame', 'gainDb'], `${field}[${index}]`);
    const frame = integer(point.frame, `${field}[${index}].frame`, 0);
    if (frame > trackDurationFrames) {
      fail(`${field}[${index}].frame exceeds the allowed duration ${trackDurationFrames}`);
    }
    if (frame <= previousFrame) fail(`${field} must have strictly increasing frames`);
    previousFrame = frame;
    const gainDb = number(point.gainDb, `${field}[${index}].gainDb`);
    if (gainDb < -60 || gainDb > 12) fail(`${field}[${index}].gainDb must be in [-60, 12]`);
    points.push({frame, gainDb});
  }
  return points;
};

export const validateAudioTracks = (
  value: unknown,
  field: string,
  assetById: ReadonlyMap<string, ProjectAsset>,
  fps: number,
  durationInFrames: number,
): AudioTrackConfig[] => {
  if (value === undefined) return [];
  const raw = array(value, field);
  if (raw.length > 32) fail(`${field} must contain at most 32 tracks`);
  const seen = new Set<string>();
  const tracks: AudioTrackConfig[] = [];
  for (const [index, entry] of raw.entries()) {
    const trackField = `${field}[${index}]`;
    const track = record(entry, trackField);
    assertKeys(
      track,
      [
        'id',
        'role',
        'assetId',
        'startFrame',
        'durationFrames',
        'sourceStartSeconds',
        'gainDb',
        'fadeInFrames',
        'fadeOutFrames',
        'muted',
        'gainAutomation',
      ],
      trackField,
    );
    const id = text(track.id, `${trackField}.id`);
    if (!PROJECT_ID_PATTERN.test(id)) fail(`${trackField}.id must be lowercase letters, digits and hyphens (3-64 chars)`);
    if (seen.has(id)) fail(`${field} contains duplicate id ${id}`);
    seen.add(id);
    const role = oneOf(track.role, AUDIO_ROLES, `${trackField}.role`);
    const assetId = text(track.assetId, `${trackField}.assetId`);
    assertApprovedAssetKind(assetById, assetId, 'audio-reference', `${trackField}.assetId`);
    const startFrame = integer(track.startFrame, `${trackField}.startFrame`);
    const durationFrames = integer(track.durationFrames, `${trackField}.durationFrames`, 1);
    if (startFrame + durationFrames > durationInFrames) {
      fail(`${trackField} exceeds the project duration ${durationInFrames}`);
    }
    const sourceStartSeconds = number(track.sourceStartSeconds, `${trackField}.sourceStartSeconds`);
    if (sourceStartSeconds < 0) fail(`${trackField}.sourceStartSeconds must be non-negative`);
    const aligned = sourceStartSeconds * fps;
    if (Math.abs(aligned - Math.round(aligned)) > 1e-6) {
      fail(`${trackField}.sourceStartSeconds must align to an output-frame boundary at ${fps}fps`);
    }
    const gainDb = number(track.gainDb, `${trackField}.gainDb`);
    if (gainDb < -60 || gainDb > 12) fail(`${trackField}.gainDb must be in [-60, 12]`);
    const fadeInFrames = integer(track.fadeInFrames, `${trackField}.fadeInFrames`, 0);
    const fadeOutFrames = integer(track.fadeOutFrames, `${trackField}.fadeOutFrames`, 0);
    if (fadeInFrames + fadeOutFrames > durationFrames) {
      fail(`${trackField} fades exceed the track duration`);
    }
    const muted = track.muted === undefined ? false : boolean(track.muted, `${trackField}.muted`);
    const gainAutomation = validateAudioAutomation(
      track.gainAutomation,
      `${trackField}.gainAutomation`,
      durationFrames,
    );
    tracks.push({
      id,
      role,
      assetId,
      startFrame,
      durationFrames,
      sourceStartSeconds,
      gainDb,
      fadeInFrames,
      fadeOutFrames,
      muted,
      gainAutomation,
    });
  }
  return tracks;
};
