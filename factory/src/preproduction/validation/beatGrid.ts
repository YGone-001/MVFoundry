import type {BeatGridReport} from '../types';
import {BEAT_GRID_ALGORITHM_VERSION} from '../types';
import {array, fail, integer, number, record} from './primitives';


export const validateBeatGridReport = (
  raw: unknown,
  context: {projectId: string; fps: number; durationInFrames: number; sourceSha256: string},
): BeatGridReport => {
  const report = record(raw, 'beatGrid');
  if (report.schemaVersion !== 1) fail('beatGrid.schemaVersion must be 1');
  if (report.projectId !== context.projectId) fail(`beatGrid.projectId must be ${context.projectId}`);
  if (report.algorithmVersion !== BEAT_GRID_ALGORITHM_VERSION) {
    fail(`beatGrid.algorithmVersion must be ${BEAT_GRID_ALGORITHM_VERSION}`);
  }
  if (report.sourceSha256 !== context.sourceSha256) fail('beatGrid source hash does not match the master audio');
  if (report.outputFps !== context.fps) fail('beatGrid outputFps does not match the project');
  if (report.durationFrames !== context.durationInFrames) fail('beatGrid durationFrames does not match the project');
  const events = array(report.beatEvents, 'beatGrid.beatEvents');
  let previous = -1;
  for (const [index, value] of events.entries()) {
    const event = record(value, `beatGrid.beatEvents[${index}]`);
    const frame = integer(event.frame, `beatGrid.beatEvents[${index}].frame`);
    if (frame < 0 || frame >= context.durationInFrames) {
      fail(`beatGrid.beatEvents[${index}].frame is outside the project`);
    }
    if (frame <= previous) fail('beatGrid.beatEvents must be strictly increasing by frame');
    previous = frame;
    if (event.source !== 'estimated' || event.classification !== 'estimated') {
      fail('beatGrid beat events must remain estimated candidates');
    }
  }
  return report as unknown as BeatGridReport;
};
