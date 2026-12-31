import assert from 'node:assert/strict';
import {formatPercentFraction2Input, parsePercentFraction2Input} from './percentFractionInput.js';

assert.equal(formatPercentFraction2Input(0), '0.00');
assert.equal(formatPercentFraction2Input(1), '100.00');
assert.equal(formatPercentFraction2Input(Number.NaN), '');
assert.equal(formatPercentFraction2Input('-'), '');
assert.equal(parsePercentFraction2Input(0, '0'), 0);
assert.equal(parsePercentFraction2Input(100, '100'), 1);
assert.equal(formatPercentFraction2Input(0.1234), '12.34');
assert.equal(formatPercentFraction2Input(null), '');
assert.equal(parsePercentFraction2Input(12.34, '12.34'), 0.1234);
assert.equal(parsePercentFraction2Input(Number.NaN, ''), null);
assert.equal(parsePercentFraction2Input(Number.NaN, '-'), null);
assert.equal(parsePercentFraction2Input(-5, '-5'), -0.05);

console.log('percentFractionInput ✓ renders percent precision while preserving fractional storage');
