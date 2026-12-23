import {WORLD_COUNTRY_PATHS} from './worldCountryPaths.js';

const aliases = new Map(WORLD_COUNTRY_PATHS.flatMap(country =>
  country.aliases.map(alias => [String(alias).toUpperCase(), country.key])));
aliases.set('UNITED STATES', 'US');
aliases.set('UK', 'GB');

export function normalizeCountryKey(value) {
  const key = String(value ?? '').trim().toUpperCase();
  return aliases.get(key) || aliases.get(/^\d+$/.test(key) ? key.padStart(3, '0') : key) || key;
}

const countryNames = typeof Intl.DisplayNames === 'function'
  ? new Intl.DisplayNames('en', {type: 'region', fallback: 'none'})
  : null;

export function countryDisplayName({key, label}) {
  const provided = String(label ?? '').trim();
  const codeLike = /^(?:[A-Z]{2,3}|[0-9]{1,3})$/.test(provided) && normalizeCountryKey(provided) === key;
  if (provided && !codeLike) return provided;
  return (/^[A-Z]{2}$/.test(key) ? countryNames?.of(key) : '') || provided || key;
}

export function countryRegionsByKey(regions = []) {
  return new Map(regions.map(region => [normalizeCountryKey(region.key), region]));
}

export {WORLD_COUNTRY_PATHS};
