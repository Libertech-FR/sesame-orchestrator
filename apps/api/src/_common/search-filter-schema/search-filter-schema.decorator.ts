/**
 * Adapted from @tacxou/nestjs_module_restools@1.1.1 (search-filter-schema), MIT License.
 * Vendored to drop the dependency (it pulled its own mongoose / @nestjs/mongoose copies).
 */
import { BadRequestException, createParamDecorator, ExecutionContext, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import deepmerge from 'deepmerge';
import type { Request } from 'express';
import { isPlainObject } from 'is-plain-object';
import { Types } from 'mongoose';
import type { ParsedQs } from 'qs';

export const FILTER_SYMBOL_EQUAL = ':';
export const FILTER_SYMBOL_GREATER = '>';
export const FILTER_SYMBOL_LESS = '<';
export const FILTER_SYMBOL_NOT_EQUAL = '!';
export const FILTER_SYMBOL_IN = '@';
export const FILTER_SYMBOL_REGEX = '^';
export const FILTER_SYMBOL_BOOLEAN = '?';
export const FILTER_SYMBOL_NUMBER = '#';
export const FILTER_SYMBOL_NOT_EMPTY = '~';

export const DEFAULT_ALLOWED_FILTERS: string[] = [
  FILTER_SYMBOL_EQUAL,
  FILTER_SYMBOL_BOOLEAN,
  FILTER_SYMBOL_NUMBER,
  FILTER_SYMBOL_NOT_EQUAL,
  FILTER_SYMBOL_GREATER,
  FILTER_SYMBOL_LESS,
  FILTER_SYMBOL_REGEX,
  FILTER_SYMBOL_IN,
  FILTER_SYMBOL_NOT_EMPTY,
];

export const DEFAULT_SCHEMA_OPTIONS = {
  loggerType: 'FilterSchemaControl',
  unsafe: false,
  queryKey: 'filters',
  strict: true,
  convertNull: true,
  convertObjectId: true,
};

export interface FilterSchemaOptions {
  loggerType?: string;
  dayjsLocale?: string;
  unsafe?: boolean;
  queryKey?: string;
  strict?: boolean;
  convertNull?: boolean;
  convertObjectId?: boolean;
}

export interface FilterSchema {
  [key: string | number]: FilterSchema;
}

export type SearchFilterInput =
  | string
  | string[]
  | ParsedQs
  | ParsedQs[]
  | undefined
  | Record<string, string | string[] | ParsedQs | ParsedQs[] | null>;

type FilterData = SearchFilterInput | null;

/** Leaf values (booleans, numbers, dates, ObjectIds...) are stored in the recursive FilterSchema shape as-is. */
const asFilterSchema = (value: unknown): FilterSchema => value as FilterSchema;

export const SearchFilterSchema = createParamDecorator(
  (options: FilterSchemaOptions | undefined, ctx: ExecutionContext): FilterSchema => {
    const resolved = { ...DEFAULT_SCHEMA_OPTIONS, ...options };
    const req = ctx.switchToHttp().getRequest<Request>();
    try {
      return filterSchema(req.query[resolved.queryKey] as SearchFilterInput, resolved);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
  },
);

export function filterSchema(filters: SearchFilterInput, options?: FilterSchemaOptions): FilterSchema {
  const resolved = { ...DEFAULT_SCHEMA_OPTIONS, ...options };
  let conditions: FilterSchema = {};
  if (typeof filters === 'object' && filters !== null && !Array.isArray(filters)) {
    const record = filters as Record<string, FilterData>;
    for (const key of Object.keys(record)) {
      const data = record[key];
      conditions = deepmerge(conditions, internalFilterbyType(key, data, DEFAULT_ALLOWED_FILTERS, resolved), {
        isMergeableObject: isPlainObject,
      });
    }
  }
  return conditions;
}

function internalFilterbyType(
  key: string,
  data: FilterData,
  allowed: string[],
  options: FilterSchemaOptions,
): FilterSchema {
  const parsed: FilterSchema = {};
  const keyCheck = key.replace(new RegExp(`[${allowed.join('')}]`, 'g'), '');
  if (keyCheck.length === 0 || (!allowed.includes(key[0]) && !/[a-zA-Z0-9-_]/.test(key[0]))) return {};

  switch (key[0]) {
    case FILTER_SYMBOL_BOOLEAN: {
      parsed[key.slice(1)] = asFilterSchema(/true|on|yes|1/i.test(`${data}`));
      break;
    }

    case FILTER_SYMBOL_NUMBER: {
      const valueHashtag = Number(data);
      if (isNaN(valueHashtag)) {
        if (options.strict) throw new Error(`Invalid filter key ${keyCheck} with number: ${data}`);
        Logger.verbose(`Invalid filter key ${keyCheck} with number: ${data}`, options.loggerType);
        break;
      }
      parsed[key.slice(1)] = asFilterSchema(valueHashtag);
      break;
    }

    case FILTER_SYMBOL_NOT_EQUAL: {
      const valueExclamation = internalFilterbyType(
        key.slice(1),
        data,
        [FILTER_SYMBOL_NUMBER, FILTER_SYMBOL_IN, FILTER_SYMBOL_EQUAL],
        options,
      );
      if (Object.keys(valueExclamation).length === 0) break;
      const typeExclamation = Object.keys(valueExclamation[keyCheck] || {})[0];
      if (typeExclamation === '$in') {
        parsed[keyCheck] = { $nin: valueExclamation[keyCheck]['$in'] };
        break;
      }
      parsed[keyCheck] = { $ne: valueExclamation[keyCheck] };
      break;
    }

    case FILTER_SYMBOL_NOT_EMPTY: {
      if (/true|on|yes|1/i.test(`${data}`)) {
        parsed[key.slice(1)] = asFilterSchema({ $exists: true, $nin: [null, ''] });
      } else {
        parsed[key.slice(1)] = asFilterSchema({ $exists: true, $in: [null, ''] });
      }
      break;
    }

    case FILTER_SYMBOL_LESS:
    case FILTER_SYMBOL_GREATER: {
      let upperLowerType = key[0] === FILTER_SYMBOL_GREATER ? '$gt' : '$lt';
      if (key[1] === '|') upperLowerType = `${upperLowerType}e`;
      const upperLowerKey = key.slice(upperLowerType.length - 2);
      const valueGreater = internalFiltersByTypeUpperLower(upperLowerType, upperLowerKey, `${data}`, options);
      if (Object.keys(valueGreater).length === 0) break;
      const subKeyGreater = Object.keys(valueGreater)[0];
      parsed[subKeyGreater] = valueGreater[subKeyGreater];
      break;
    }

    case FILTER_SYMBOL_REGEX: {
      const re = `${data}`.trim().split('/');
      if (re[0] !== '' || re.length < 3) {
        if (options.strict) throw new Error(`Invalid filter key ${keyCheck} with regex: ${data}`);
        Logger.verbose(`Invalid filter key ${keyCheck} with regex: ${data}`, options.loggerType);
        break;
      }
      re.shift();
      const $options = re.pop();
      parsed[key.slice(1)] = asFilterSchema({ $regex: re.join('') });
      if ($options) parsed[key.slice(1)]['$options'] = asFilterSchema($options);
      break;
    }

    case FILTER_SYMBOL_IN: {
      let subKeyAt: string | undefined;
      const $in: FilterSchema[] = [];
      const normalizedData = Array.isArray(data)
        ? data
        : typeof data === 'string' && data.includes(',')
          ? data
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : null;
      if (!Array.isArray(normalizedData)) {
        if (options.strict) throw new Error(`Invalid filter key ${keyCheck} with bad array: ${data}`);
        Logger.verbose(`Invalid filter key ${keyCheck} with bad array: ${data}`, options.loggerType);
        break;
      }
      for (const d of normalizedData) {
        const valueAt = internalFilterbyType(key.slice(1), d as FilterData, [FILTER_SYMBOL_NUMBER], options);
        if (Object.keys(valueAt).length === 0) break;
        subKeyAt = Object.keys(valueAt)[0];
        $in.push(valueAt[subKeyAt]);
      }
      if (!subKeyAt) {
        if (options.strict) throw new Error(`Invalid filter key ${keyCheck} with array: ${JSON.stringify(data)}`);
        Logger.verbose(`Invalid filter key ${keyCheck} with array: ${JSON.stringify(data)}`, options.loggerType);
        break;
      }
      parsed[subKeyAt] = asFilterSchema({ $in });
      break;
    }

    case FILTER_SYMBOL_EQUAL: {
      if (Array.isArray(data)) {
        if (options.strict)
          throw new Error(`Invalid filter key ${keyCheck} with strict array: ${JSON.stringify(data)}`);
        Logger.verbose(
          `Invalid filter key ${keyCheck} with strict string: ${JSON.stringify(data)}`,
          options.loggerType,
        );
        break;
      }
      if (options.convertObjectId && Types.ObjectId.isValid(`${data}`)) {
        parsed[key.slice(1)] = asFilterSchema(new Types.ObjectId(`${data}`));
        break;
      }
      if (options.convertNull && data === 'null') {
        parsed[key.slice(1)] = asFilterSchema(null);
        break;
      }
      parsed[key.slice(1)] = asFilterSchema(`${data}`);
      break;
    }

    default: {
      if (!options.unsafe && Array.isArray(data)) {
        if (options.strict) throw new Error(`Invalid filter key ${keyCheck} with unsafe: ${JSON.stringify(data)}`);
        Logger.verbose(`Invalid filter key ${keyCheck} with unsafe: ${JSON.stringify(data)}`, options.loggerType);
        break;
      }
      parsed[key] = asFilterSchema(data);
      break;
    }
  }

  return parsed;
}

function internalFiltersByTypeUpperLower(
  type: string,
  key: string,
  data: string,
  options: FilterSchemaOptions,
): FilterSchema {
  const parsed: FilterSchema = {};
  if (key[0] !== FILTER_SYMBOL_NUMBER) {
    const dayjsDate = dayjs(data, options.dayjsLocale);
    if (!dayjsDate.isValid() || dayjsDate.toDate().toString() === 'Invalid Date') {
      if (options.strict) throw new Error(`Invalid filter key ${key} with date: ${data}`);
      Logger.verbose(`Invalid filter key ${key} with date: ${data}`, options.loggerType);
      return {};
    }
    parsed[key] = {};
    parsed[key][type] = asFilterSchema(dayjsDate.toDate());
    return parsed;
  }

  const value = internalFilterbyType(key, data, [FILTER_SYMBOL_NUMBER], options);
  if (Object.keys(value).length === 0) return {};
  const subKey = Object.keys(value)[0];
  parsed[subKey] = {};
  parsed[subKey][type] = asFilterSchema(value[subKey]);
  return parsed;
}
