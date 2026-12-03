/**
 * Shared validation primitives.
 *
 * Configuration (`config/validate.ts`), preproduction (`preproduction/validate.ts`)
 * and any future contract validator used to carry private copies of these helpers,
 * which is how bounds and error wording drifted apart. The primitives themselves are
 * error-agnostic: each caller supplies the `fail` function that throws its own error
 * class, so `ConfigValidationError` and `PreproductionError` stay distinct while the
 * rules and messages stay identical.
 *
 * This module performs no I/O and knows nothing about projects, assets or media.
 */

export type SchemaFail = (message: string) => never;

export type SchemaOptions = {
  /**
   * Sentence appended to a non-finite number. Configuration uses
   * "must be a finite number"; preproduction historically used "must be finite".
   * Both are preserved so existing messages do not change.
   */
  numberMessage?: string;
};

export type Schema = {
  isRecord: (value: unknown) => value is Record<string, unknown>;
  record: (value: unknown, field: string) => Record<string, unknown>;
  text: (value: unknown, field: string) => string;
  optionalText: (value: unknown, field: string) => string | undefined;
  integer: (value: unknown, field: string, minimum?: number) => number;
  number: (value: unknown, field: string) => number;
  boolean: (value: unknown, field: string) => boolean;
  array: (value: unknown, field: string) => unknown[];
  oneOf: <T extends string>(value: unknown, allowed: readonly T[], field: string) => T;
  assertKeys: (value: Record<string, unknown>, allowed: readonly string[], field: string) => void;
  uniqueIds: (items: Array<{id: string}>, field: string) => void;
  /** Range check that reports the received value. */
  numberInRange: (value: unknown, field: string, minimum: number, maximum: number) => number;
  optionalNumberInRange: (
    value: unknown,
    field: string,
    fallback: number,
    minimum: number,
    maximum: number,
  ) => number;
  /** Range check without echoing the received value (preproduction wording). */
  bounded: (value: unknown, field: string, minimum: number, maximum: number) => number;
  optionalNumber: (value: unknown, field: string, fallback: number) => number;
};

export const createSchema = (fail: SchemaFail, options: SchemaOptions = {}): Schema => {
  const numberMessage = options.numberMessage ?? 'must be a finite number';

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

  const record = (value: unknown, field: string): Record<string, unknown> => {
    if (!isRecord(value)) fail(`${field} must be an object`);
    return value;
  };

  const text = (value: unknown, field: string): string => {
    if (typeof value !== 'string' || value.trim() === '') fail(`${field} must be a non-empty string`);
    return value;
  };

  const optionalText = (value: unknown, field: string): string | undefined =>
    value === undefined ? undefined : text(value, field);

  const integer = (value: unknown, field: string, minimum = 0): number => {
    if (!Number.isInteger(value) || (value as number) < minimum) {
      fail(`${field} must be an integer >= ${minimum}`);
    }
    return value as number;
  };

  const number = (value: unknown, field: string): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${field} ${numberMessage}`);
    return value;
  };

  const boolean = (value: unknown, field: string): boolean => {
    if (typeof value !== 'boolean') fail(`${field} must be a boolean`);
    return value;
  };

  const array = (value: unknown, field: string): unknown[] => {
    if (!Array.isArray(value)) fail(`${field} must be an array`);
    return value;
  };

  const oneOf = <T extends string>(value: unknown, allowed: readonly T[], field: string): T => {
    if (typeof value !== 'string' || !allowed.includes(value as T)) {
      fail(`${field} must be one of: ${allowed.join(', ')}`);
    }
    return value as T;
  };

  const assertKeys = (
    value: Record<string, unknown>,
    allowed: readonly string[],
    field: string,
  ): void => {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) fail(`${field} contains unsupported key ${key}`);
    }
  };

  const uniqueIds = (items: Array<{id: string}>, field: string): void => {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.id)) fail(`${field} contains duplicate id ${item.id}`);
      seen.add(item.id);
    }
  };

  const numberInRange = (
    value: unknown,
    field: string,
    minimum: number,
    maximum: number,
  ): number => {
    const parsed = number(value, field);
    if (parsed < minimum || parsed > maximum) {
      fail(`${field} must be in [${minimum}, ${maximum}], received ${parsed}`);
    }
    return parsed;
  };

  const optionalNumberInRange = (
    value: unknown,
    field: string,
    fallback: number,
    minimum: number,
    maximum: number,
  ): number => (value === undefined ? fallback : numberInRange(value, field, minimum, maximum));

  const bounded = (value: unknown, field: string, minimum: number, maximum: number): number => {
    const parsed = number(value, field);
    if (parsed < minimum || parsed > maximum) fail(`${field} must be in [${minimum}, ${maximum}]`);
    return parsed;
  };

  const optionalNumber = (value: unknown, field: string, fallback: number): number =>
    value === undefined ? fallback : number(value, field);

  return {
    isRecord,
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
    bounded,
    optionalNumber,
  };
};
