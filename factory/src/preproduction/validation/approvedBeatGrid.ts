import type {ApprovedBeatGrid, BeatGridReport} from '../types';
import {BEAT_INTERPRETATIONS, approval, array, assertKeys, boolean, fail, integer, number, oneOf, record, text, textArray} from './primitives';


const sameNumbers = (left: readonly number[], right: readonly number[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

const sameText = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

/**
 * Re-validate a recorded beat-grid approval against the beat grid that is
 * currently on disk. Any reanalysis that changes the estimate invalidates the
 * approval, so an estimated candidate can only reach director timing through a
 * review that still matches the measured evidence.
 */
export const validateApprovedBeatGrid = (
  raw: unknown,
  context: {
    projectId: string;
    fps: number;
    durationInFrames: number;
    sourceSha256: string;
    beatGridPath: string;
  },
  report: BeatGridReport | null,
): ApprovedBeatGrid => {
  const document = record(raw, 'approvedBeatGrid');
  assertKeys(document, ['schemaVersion', 'projectId', 'status', 'source', 'selected'], 'approvedBeatGrid');
  if (document.schemaVersion !== 1) fail('approvedBeatGrid.schemaVersion must be 1');
  if (text(document.projectId, 'approvedBeatGrid.projectId') !== context.projectId) {
    fail(`approvedBeatGrid.projectId must be ${context.projectId}`);
  }
  if (document.status !== 'approved') {
    fail('approvedBeatGrid.status must be "approved"; an unapproved candidate cannot drive director timing');
  }
  if (!report) {
    fail('approvedBeatGrid refers to a beat grid that is missing; run analyze-beats and re-approve');
  }
  if (!report.estimatedTempo) {
    fail('The current beat grid has insufficient rhythmic evidence and cannot be approved as timing');
  }
  if (report.evidence.tempoChangeSuspected) {
    fail('The current beat grid suspects a tempo change; a constant-tempo approval is not valid');
  }
  const source = record(document.source, 'approvedBeatGrid.source');
  assertKeys(
    source,
    [
      'beatGridPath',
      'algorithmVersion',
      'sourceSha256',
      'candidateBpm',
      'confidence',
      'quality',
      'ambiguity',
      'candidateBeatFrames',
      'candidateBeatIds',
    ],
    'approvedBeatGrid.source',
  );
  if (text(source.beatGridPath, 'approvedBeatGrid.source.beatGridPath') !== context.beatGridPath) {
    fail(`approvedBeatGrid.source.beatGridPath must be ${context.beatGridPath}`);
  }
  if (source.algorithmVersion !== report.algorithmVersion) {
    fail('approvedBeatGrid was made from a different beat-grid algorithm version; re-analyze and re-approve');
  }
  if (source.sourceSha256 !== report.sourceSha256 || source.sourceSha256 !== context.sourceSha256) {
    fail('approvedBeatGrid source audio hash does not match the current master audio and beat grid');
  }
  const candidateBpm = number(source.candidateBpm, 'approvedBeatGrid.source.candidateBpm');
  if (candidateBpm !== report.estimatedTempo.bpm) {
    fail('approvedBeatGrid candidate BPM does not match the current beat grid; the approval is stale');
  }
  const confidence = number(source.confidence, 'approvedBeatGrid.source.confidence');
  if (confidence !== report.estimatedTempo.confidence) {
    fail('approvedBeatGrid confidence does not match the current beat grid; the approval is stale');
  }
  if (oneOf(source.quality, ['high', 'medium', 'low', 'insufficient'], 'approvedBeatGrid.source.quality') !== report.estimatedTempo.quality) {
    fail('approvedBeatGrid quality does not match the current beat grid; the approval is stale');
  }
  const ambiguity = record(source.ambiguity, 'approvedBeatGrid.source.ambiguity');
  assertKeys(ambiguity, ['halfTempo', 'doubleTempo', 'offbeatOnsets', 'notes'], 'approvedBeatGrid.source.ambiguity');
  const halfTempo = boolean(ambiguity.halfTempo, 'approvedBeatGrid.source.ambiguity.halfTempo');
  const doubleTempo = boolean(ambiguity.doubleTempo, 'approvedBeatGrid.source.ambiguity.doubleTempo');
  if (halfTempo !== report.estimatedTempo.ambiguity.halfTempo || doubleTempo !== report.estimatedTempo.ambiguity.doubleTempo) {
    fail('approvedBeatGrid ambiguity flags do not match the current beat grid');
  }
  if (integer(ambiguity.offbeatOnsets, 'approvedBeatGrid.source.ambiguity.offbeatOnsets') !== report.estimatedTempo.ambiguity.offbeatOnsets) {
    fail('approvedBeatGrid offbeat transient count does not match the current beat grid');
  }
  const candidateFrames = array(source.candidateBeatFrames, 'approvedBeatGrid.source.candidateBeatFrames').map(
    (value, index) => integer(value, `approvedBeatGrid.source.candidateBeatFrames[${index}]`),
  );
  const reportFrames = report.beatEvents.map((event) => event.frame);
  if (!sameNumbers(candidateFrames, reportFrames)) {
    fail('approvedBeatGrid candidate beat frames do not match the current beat grid; the approval is stale');
  }
  const candidateIds = array(source.candidateBeatIds, 'approvedBeatGrid.source.candidateBeatIds').map(
    (value, index) => text(value, `approvedBeatGrid.source.candidateBeatIds[${index}]`),
  );
  if (!sameText(candidateIds, report.beatEvents.map((event) => event.id))) {
    fail('approvedBeatGrid candidate beat ids do not match the current beat grid; the approval is stale');
  }

  const selected = record(document.selected, 'approvedBeatGrid.selected');
  assertKeys(
    selected,
    ['bpm', 'interpretation', 'ambiguityAcknowledged', 'selectedBy', 'beatFrames', 'beatIds', 'reviewNotes', 'approvalRevision'],
    'approvedBeatGrid.selected',
  );
  const interpretation = oneOf(
    selected.interpretation,
    BEAT_INTERPRETATIONS,
    'approvedBeatGrid.selected.interpretation',
  );
  if ((halfTempo || doubleTempo) && !boolean(selected.ambiguityAcknowledged, 'approvedBeatGrid.selected.ambiguityAcknowledged')) {
    fail('The approved beat grid must acknowledge the reported competing tempo interpretations');
  }
  if (interpretation === 'half-tempo' && !halfTempo) {
    fail('A half-tempo approval requires a competing half-tempo candidate in the beat grid');
  }
  const expectedBpm = interpretation === 'as-estimated' ? candidateBpm : candidateBpm / 2;
  const selectedBpm = number(selected.bpm, 'approvedBeatGrid.selected.bpm');
  if (Math.abs(selectedBpm - expectedBpm) > expectedBpm * 0.01) {
    fail(`approvedBeatGrid.selected.bpm must match the ${interpretation} interpretation of ${candidateBpm} BPM`);
  }
  const expectedFrames = interpretation === 'as-estimated'
    ? reportFrames
    : reportFrames.filter((_, index) => index % 2 === 0);
  const expectedIds = interpretation === 'as-estimated'
    ? report.beatEvents.map((event) => event.id)
    : report.beatEvents.filter((_, index) => index % 2 === 0).map((event) => event.id);
  if (expectedFrames.length < 1) fail('The approved beat interpretation produced no beats');
  const beatFrames = array(selected.beatFrames, 'approvedBeatGrid.selected.beatFrames').map(
    (value, index) => integer(value, `approvedBeatGrid.selected.beatFrames[${index}]`),
  );
  if (beatFrames.length > 512) fail('approvedBeatGrid.selected.beatFrames must contain at most 512 entries');
  for (const [index, frame] of beatFrames.entries()) {
    if (frame >= context.durationInFrames) {
      fail(`approvedBeatGrid.selected.beatFrames[${index}] is outside the project duration`);
    }
  }
  if (!sameNumbers(beatFrames, expectedFrames)) {
    fail('approvedBeatGrid.selected.beatFrames must be the beats measured by the approved interpretation');
  }
  const beatIds = array(selected.beatIds, 'approvedBeatGrid.selected.beatIds').map(
    (value, index) => text(value, `approvedBeatGrid.selected.beatIds[${index}]`),
  );
  if (!sameText(beatIds, expectedIds)) {
    fail('approvedBeatGrid.selected.beatIds must reference the candidate beat ids of the approved interpretation');
  }
  if (selected.selectedBy !== 'user') fail('approvedBeatGrid.selected.selectedBy must be "user"');
  const reviewNotes = text(selected.reviewNotes, 'approvedBeatGrid.selected.reviewNotes');
  const approvalRevision = integer(selected.approvalRevision, 'approvedBeatGrid.selected.approvalRevision', 1);
  return {
    schemaVersion: 1,
    projectId: context.projectId,
    status: 'approved',
    source: {
      beatGridPath: context.beatGridPath,
      algorithmVersion: report.algorithmVersion,
      sourceSha256: String(report.sourceSha256),
      candidateBpm,
      confidence,
      quality: report.estimatedTempo.quality,
      ambiguity: {
        halfTempo,
        doubleTempo,
        offbeatOnsets: report.estimatedTempo.ambiguity.offbeatOnsets,
        notes: textArray(ambiguity.notes, 'approvedBeatGrid.source.ambiguity.notes'),
      },
      candidateBeatFrames: candidateFrames,
      candidateBeatIds: candidateIds,
    },
    selected: {
      bpm: selectedBpm,
      interpretation,
      ambiguityAcknowledged: Boolean(selected.ambiguityAcknowledged),
      selectedBy: 'user',
      beatFrames,
      beatIds,
      reviewNotes,
      approvalRevision,
    },
  };
};
