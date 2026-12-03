import type {AnnotationDocument, ManualBeatAnchor, ManualBpm, ManualCutCue, SectionAnnotation} from '../types';
import {approval, array, assertFrameTime, assertKeys, boolean, fail, integer, number, optionalText, record, text, uniqueIds, userSource, type PreproductionContext} from './primitives';


const validateManualBpm = (value: unknown): ManualBpm | null => {
  if (value === null || value === undefined) return null;
  const item = record(value, 'annotations.bpm');
  assertKeys(item, ['value', 'source', 'approval', 'notes'], 'annotations.bpm');
  const result: ManualBpm = {
    value: number(item.value, 'annotations.bpm.value'),
    source: userSource(item.source, 'annotations.bpm.source'),
    approval: approval(item.approval, 'annotations.bpm.approval'),
  };
  if (result.value < 1 || result.value > 400) fail('annotations.bpm.value must be in [1, 400]');
  const notes = optionalText(item.notes, 'annotations.bpm.notes');
  if (notes !== undefined) result.notes = notes;
  return result;
};

const validateBeatAnchor = (value: unknown, index: number, context: PreproductionContext): ManualBeatAnchor => {
  const field = `annotations.beatAnchors[${index}]`;
  const item = record(value, field);
  assertKeys(item, ['id', 'frame', 'timeSeconds', 'source', 'approval', 'notes'], field);
  const frame = integer(item.frame, `${field}.frame`);
  if (frame >= context.durationInFrames) fail(`${field}.frame must be inside the project duration`);
  const timeSeconds = number(item.timeSeconds, `${field}.timeSeconds`);
  assertFrameTime(frame, timeSeconds, context.fps, field);
  const result: ManualBeatAnchor = {
    id: text(item.id, `${field}.id`),
    frame,
    timeSeconds,
    source: userSource(item.source, `${field}.source`),
    approval: approval(item.approval, `${field}.approval`),
  };
  const notes = optionalText(item.notes, `${field}.notes`);
  if (notes !== undefined) result.notes = notes;
  return result;
};

const validateCutCue = (value: unknown, index: number, context: PreproductionContext): ManualCutCue => {
  const field = `annotations.cutCues[${index}]`;
  const item = record(value, field);
  assertKeys(item, ['id', 'frame', 'timeSeconds', 'label', 'source', 'approval', 'notes'], field);
  const frame = integer(item.frame, `${field}.frame`);
  if (frame >= context.durationInFrames) fail(`${field}.frame must be inside the project duration`);
  const timeSeconds = number(item.timeSeconds, `${field}.timeSeconds`);
  assertFrameTime(frame, timeSeconds, context.fps, field);
  const result: ManualCutCue = {
    id: text(item.id, `${field}.id`),
    frame,
    timeSeconds,
    label: text(item.label, `${field}.label`),
    source: userSource(item.source, `${field}.source`),
    approval: approval(item.approval, `${field}.approval`),
  };
  const notes = optionalText(item.notes, `${field}.notes`);
  if (notes !== undefined) result.notes = notes;
  return result;
};

const validateSection = (value: unknown, index: number, context: PreproductionContext): SectionAnnotation => {
  const field = `annotations.sections[${index}]`;
  const item = record(value, field);
  assertKeys(item, ['id', 'label', 'startFrame', 'endFrame', 'source', 'approval', 'notes'], field);
  const startFrame = integer(item.startFrame, `${field}.startFrame`);
  const endFrame = integer(item.endFrame, `${field}.endFrame`);
  if (endFrame <= startFrame) fail(`${field} must satisfy startFrame < endFrame`);
  if (endFrame > context.durationInFrames) fail(`${field}.endFrame exceeds the project duration`);
  const result: SectionAnnotation = {
    id: text(item.id, `${field}.id`),
    label: text(item.label, `${field}.label`),
    startFrame,
    endFrame,
    source: userSource(item.source, `${field}.source`),
    approval: approval(item.approval, `${field}.approval`),
  };
  const notes = optionalText(item.notes, `${field}.notes`);
  if (notes !== undefined) result.notes = notes;
  return result;
};

export const validateAnnotations = (
  raw: unknown,
  context: PreproductionContext,
  options: {requireApproved?: boolean; requireCoverage?: boolean} = {},
): AnnotationDocument => {
  const document = record(raw, 'annotations');
  assertKeys(document, ['schemaVersion', 'projectId', 'bpm', 'beatAnchors', 'cutCues', 'sections'], 'annotations');
  if (document.schemaVersion !== 1) fail('annotations.schemaVersion must be 1');
  if (text(document.projectId, 'annotations.projectId') !== context.projectId) {
    fail(`annotations.projectId must be ${context.projectId}`);
  }
  const bpm = validateManualBpm(document.bpm);
  const rawAnchors = document.beatAnchors === undefined ? [] : array(document.beatAnchors, 'annotations.beatAnchors');
  const rawCuts = document.cutCues === undefined ? [] : array(document.cutCues, 'annotations.cutCues');
  const rawSections = document.sections === undefined ? [] : array(document.sections, 'annotations.sections');
  if (rawAnchors.length > 512) fail('annotations.beatAnchors must contain at most 512 entries');
  if (rawCuts.length > 256) fail('annotations.cutCues must contain at most 256 entries');
  if (rawSections.length > 64) fail('annotations.sections must contain at most 64 entries');

  const beatAnchors = rawAnchors.map((item, index) => validateBeatAnchor(item, index, context));
  const cutCues = rawCuts.map((item, index) => validateCutCue(item, index, context));
  const sections = rawSections.map((item, index) => validateSection(item, index, context));
  uniqueIds(beatAnchors, 'annotations.beatAnchors');
  uniqueIds(cutCues, 'annotations.cutCues');
  uniqueIds(sections, 'annotations.sections');
  for (let index = 1; index < beatAnchors.length; index++) {
    if (beatAnchors[index].frame <= beatAnchors[index - 1].frame) {
      fail('annotations.beatAnchors must have strictly increasing frames');
    }
  }
  for (let index = 1; index < cutCues.length; index++) {
    if (cutCues[index].frame <= cutCues[index - 1].frame) {
      fail('annotations.cutCues must have strictly increasing frames');
    }
  }
  for (let index = 1; index < sections.length; index++) {
    if (sections[index].startFrame < sections[index - 1].endFrame) {
      fail('annotations.sections must not overlap');
    }
  }
  if (options.requireCoverage) {
    if (sections.length === 0) fail('annotations.sections are required for a render-ready storyboard');
    if (sections[0].startFrame !== 0) fail('annotations.sections must start at frame 0');
    if (sections[sections.length - 1].endFrame !== context.durationInFrames) {
      fail('annotations.sections must end at the project duration');
    }
    for (let index = 1; index < sections.length; index++) {
      if (sections[index].startFrame !== sections[index - 1].endFrame) {
        fail('annotations.sections contain a gap or overlap');
      }
    }
  }
  if (options.requireApproved) {
    if (bpm && bpm.approval !== 'approved') fail('annotations.bpm must be approved');
    if (beatAnchors.some((entry) => entry.approval !== 'approved')) {
      fail('annotations.beatAnchors must all be approved');
    }
    if (cutCues.some((entry) => entry.approval !== 'approved')) {
      fail('annotations.cutCues must all be approved');
    }
    if (sections.some((entry) => entry.approval !== 'approved')) {
      fail('annotations.sections must all be approved');
    }
  }
  return {schemaVersion: 1, projectId: context.projectId, bpm, beatAnchors, cutCues, sections};
};
