/**
 * Output-frame ranges.
 *
 * The canonical syntax is half-open `start:end`, which matches the integer
 * output-frame clock used everywhere else. The older inclusive `start-end` form
 * is still parsed so existing commands keep their meaning, but it is reported as
 * legacy so callers can warn instead of silently keeping two conventions.
 *
 * Pure: this never reads a project or touches the filesystem.
 */
export type ParsedFrameRange =
  | {start: number; end: number; legacy: boolean; error?: undefined}
  | {start?: undefined; end?: undefined; legacy?: undefined; error: string};

export const parseFrameRange = (
  raw: unknown,
  options: {durationInFrames?: number} = {},
): ParsedFrameRange => {
  const text = String(raw ?? '').trim();
  const halfOpen = /^(\d+):(\d+)$/.exec(text);
  const legacy = halfOpen ? null : /^(\d+)-(\d+)$/.exec(text);
  const match = halfOpen ?? legacy;
  if (!match) {
    return {
      error: `expected start:end (half-open) or start-end (legacy inclusive), received "${text}"`,
    };
  }

  const start = Number(match[1]);
  const end = halfOpen ? Number(match[2]) : Number(match[2]) + 1;
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    return {error: 'frame bounds must be integers'};
  }
  if (start < 0) return {error: 'the start frame must be non-negative'};
  if (end <= start) return {error: 'the end frame must be greater than the start frame'};
  if (options.durationInFrames !== undefined && end > options.durationInFrames) {
    return {error: `the range exceeds the project duration of ${options.durationInFrames} frames`};
  }

  return {start, end, legacy: legacy !== null};
};

export const formatFrameRange = (range: {start: number; end: number}): string =>
  `${range.start}:${range.end}`;
