import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('./index.jsx', import.meta.url), 'utf8');

const pills = source.slice(source.indexOf("=== 'pills')"), source.indexOf('const remove = (tag, index)'));
assert.match(pills, /<FilterChips[^>]+options=\{chipOptions\}/);

console.log('Blueprint pill multi-select contract passed');
