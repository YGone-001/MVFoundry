import type {ApprovalStatus, LyricsDocument, LyricLine, SectionAnnotation} from '../types';
import {approval, array, assertKeys, fail, number, optionalText, record, text, type PreproductionContext} from './primitives';


const validateLyricLine = (
  value: unknown,
  index: number,
  context: PreproductionContext,
  sectionById: Map<string, SectionAnnotation>,
): Omit<LyricLine, 'id' | 'approval' | 'source'> => {
  const field = `lyrics.lines[${index}]`;
  const item = record(value, field);
  assertKeys(item, ['timeSeconds', 'text', 'sectionId'], field);
  const timeSeconds = number(item.timeSeconds, `${field}.timeSeconds`);
  if (timeSeconds < 0) fail(`${field}.timeSeconds must be non-negative`);
  if (timeSeconds > context.durationInFrames / context.fps + 1 / context.fps) {
    fail(`${field}.timeSeconds is beyond the project duration`);
  }
  const frame = Math.round(timeSeconds * context.fps);
  if (frame > context.durationInFrames) fail(`${field} maps beyond the project duration`);
  const lyricText = text(item.text, `${field}.text`);
  const sectionId = optionalText(item.sectionId, `${field}.sectionId`) ?? null;
  if (sectionId !== null) {
    const section = sectionById.get(sectionId);
    if (!section) fail(`${field}.sectionId references unknown section ${sectionId}`);
    if (section.approval !== 'approved') fail(`${field}.sectionId references unapproved section ${sectionId}`);
    if (frame < section.startFrame || frame >= section.endFrame) {
      fail(`${field} lies outside section ${sectionId}`);
    }
  }
  return {timeSeconds, frame, text: lyricText, sectionId};
};

const finalizeLyrics = (
  projectId: string,
  language: string,
  format: 'lrc' | 'json',
  sourcePath: string,
  sourceSha256: string,
  lines: Omit<LyricLine, 'id' | 'approval' | 'source'>[],
  approvalStatus: ApprovalStatus,
  context: PreproductionContext,
): LyricsDocument => {
  const sorted = [...lines].sort((left, right) => left.timeSeconds - right.timeSeconds);
  for (let index = 1; index < sorted.length; index++) {
    if (sorted[index].timeSeconds <= sorted[index - 1].timeSeconds) {
      fail('lyrics timestamps must be strictly increasing; overlapping/duplicate lines are not accepted');
    }
  }
  if (sorted.length === 0) fail('lyrics file contains no timed lines');
  if (sorted.length > 512) fail('lyrics contains more than 512 lines');
  const sectionById = new Map((context.sections ?? []).map((section) => [section.id, section]));
  for (const line of sorted) {
    if (line.sectionId && !sectionById.has(line.sectionId)) {
      fail(`lyrics sectionId references unknown section ${line.sectionId}`);
    }
  }
  return {
    schemaVersion: 1,
    projectId,
    language,
    format,
    sourcePath,
    sourceSha256,
    lines: sorted.map((line, index) => ({
      ...line,
      id: `LYRIC-${String(index + 1).padStart(3, '0')}`,
      approval: approvalStatus,
      source: 'user',
    })),
    approval: approvalStatus,
  };
};

const parseLrcTimestamp = (value: string): number => {
  const match = value.match(/^(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?$/);
  if (!match) fail(`Invalid LRC timestamp [${value}]`);
  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  const fraction = match[3] ?? '0';
  const milliseconds = Number(fraction.padEnd(3, '0'));
  if (seconds >= 60 || milliseconds >= 1000) fail(`Invalid LRC timestamp [${value}]`);
  return minutes * 60 + seconds + milliseconds / 1000;
};

export const parseLrcLyrics = (input: {
  text: string;
  language: string;
  sourcePath: string;
  sourceSha256: string;
  approval: ApprovalStatus;
  context: PreproductionContext;
}): LyricsDocument => {
  const lines: Omit<LyricLine, 'id' | 'approval' | 'source'>[] = [];
  let offsetSeconds = 0;
  for (const rawLine of input.text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '') continue;
    const offset = line.match(/^\[offset:([+-]?\d+)\]$/i);
    if (offset) {
      offsetSeconds = Number(offset[1]) / 1000;
      continue;
    }
    if (/^\[(ti|ar|al|by|la|length):/i.test(line)) continue;
    const timestamps: number[] = [];
    let cursor = 0;
    const timestampPattern = /\[([0-9]{1,3}:[0-9]{2}(?:[.:][0-9]{1,3})?)\]/g;
    let match: RegExpExecArray | null;
    while ((match = timestampPattern.exec(line)) !== null) {
      if (match.index !== cursor) break;
      timestamps.push(parseLrcTimestamp(match[1]));
      cursor = timestampPattern.lastIndex;
    }
    if (timestamps.length === 0) {
      fail(`LRC line has no timestamp: ${line}`);
    }
    const lyricText = line.slice(cursor).trim();
    if (lyricText === '') fail(`LRC line has empty text: ${line}`);
    for (const timestamp of timestamps) {
      const timeSeconds = timestamp + offsetSeconds;
      if (timeSeconds < 0) fail('LRC offset moves a timestamp before zero');
      const frame = Math.round(timeSeconds * input.context.fps);
      if (frame > input.context.durationInFrames) fail('LRC timestamp is beyond the project duration');
      lines.push({timeSeconds, frame, text: lyricText, sectionId: null});
    }
  }
  return finalizeLyrics(
    input.context.projectId,
    input.language,
    'lrc',
    input.sourcePath,
    input.sourceSha256,
    lines,
    input.approval,
    input.context,
  );
};

export const validateJsonLyrics = (input: {
  raw: unknown;
  language: string;
  sourcePath: string;
  sourceSha256: string;
  context: PreproductionContext;
}): LyricsDocument => {
  const document = record(input.raw, 'lyrics');
  assertKeys(document, ['schemaVersion', 'language', 'format', 'approval', 'lines'], 'lyrics');
  if (document.schemaVersion !== 1) fail('lyrics.schemaVersion must be 1');
  if (document.format !== 'json') fail('lyrics.format must be "json" for a structured lyrics file');
  const language = text(document.language, 'lyrics.language');
  const approvalStatus = approval(document.approval, 'lyrics.approval');
  const sectionById = new Map((input.context.sections ?? []).map((section) => [section.id, section]));
  const rawLines = array(document.lines, 'lyrics.lines');
  const lines = rawLines.map((line, index) =>
    validateLyricLine(line, index, input.context, sectionById),
  );
  return finalizeLyrics(
    input.context.projectId,
    language || input.language,
    'json',
    input.sourcePath,
    input.sourceSha256,
    lines,
    approvalStatus,
    input.context,
  );
};
