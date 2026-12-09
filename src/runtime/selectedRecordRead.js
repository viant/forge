import {extractData} from '../reporting/dataEnvelopeModel.js';
import {resolveSelector} from '../utils/selector.js';

function identity(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value === 'string' && value.trim()) {
    return /^-?\d+$/.test(value) ? BigInt(value).toString() : value;
  }
  throw new Error('A selected record has an invalid identity or scope value.');
}

export function selectedRecordKeys(ids) {
  const keys = ids.map(identity);
  if (!keys.length || new Set(keys).size !== keys.length) throw new Error('Select one or more distinct records.');
  return keys;
}

export function selectedRecordScope(fields, parameters) {
  return Object.entries(fields || {}).map(([field, parameter]) => {
    const value = parameters[parameter];
    return [field, identity(Array.isArray(value) && value.length === 1 ? value[0] : value)];
  });
}

export function orderedSelectedRecords(records, keys, field, scope) {
  if (records.length !== keys.length) throw new Error('The reader did not return exactly the selected records.');
  const positions = new Map(keys.map((key, index) => [key, index]));
  const result = new Array(keys.length);
  for (const record of records) {
    const index = positions.get(identity(resolveSelector(record, field)));
    if (index === undefined || result[index] !== undefined) throw new Error('The reader returned an extra or duplicate record.');
    for (const [selector, expected] of scope) {
      if (identity(resolveSelector(record, selector)) !== expected) throw new Error('The reader returned a record outside the requested scope.');
    }
    result[index] = record;
  }
  return result;
}

export async function fetchSelectedRecords({reader, selectors, parameters, keys, field, scope, options, isCurrent}) {
  const response = await reader.fetchRecords({...options, parameters, cache: {bypassCache: true}});
  if (isCurrent && !isCurrent()) return null;
  const {records} = extractData(selectors, undefined, response, true);
  return orderedSelectedRecords(records, keys, field, scope);
}
