import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

import {resolveTableCellBadge, resolveTableCellBadges} from './tableCellBadge.js';

const context = {signals: {authorization: {peek: () => ({principal: {features: ['FEATURE_PRIORITY']}})}}};
const badge = {
  label: 'Priority',
  icon: 'endorsed',
  field: 'planType',
  equals: 2,
  tone: 'accent',
  visibleWhen: {source: 'authorization', field: 'principal.features', contains: 'FEATURE_PRIORITY'},
};

assert.equal(resolveTableCellBadge({planType: 1}, badge, context), null);
assert.deepEqual(resolveTableCellBadge({planType: 2}, badge, context), {
  label: 'Priority', icon: 'endorsed', tone: 'accent', className: '', tooltip: 'Priority', replaceValue: false, hideLabel: false,
});
assert.equal(resolveTableCellBadge({planType: 2}, badge, {signals: {authorization: {peek: () => ({principal: {features: []}})}}}), null);

const listBadge = {field: 'details.labels', each: true, tone: 'accent', visibleWhen: badge.visibleWhen};
const row = {details: {labels: [' Seasonal ', '', {label: 'ignored'}, 'Priority']}};
assert.deepEqual(resolveTableCellBadges(row, listBadge, context).map(({label, tone, tooltip}) => [label, tone, tooltip]), [
  ['Seasonal', 'accent', 'Seasonal'],
  ['Priority', 'accent', 'Priority'],
]);
assert.deepEqual(resolveTableCellBadges(row, listBadge, null), []);
assert.deepEqual(resolveTableCellBadges({details: {labels: 'Seasonal'}}, listBadge, context), []);

assert.deepEqual(resolveTableCellBadge({status: 4}, {
  field: 'status',
  valueMap: {'0': 'Inactive', '4': 'Completed'},
  toneMap: {'0': 'neutral', '4': 'info'},
  replaceValue: true,
}), {
  label: 'Completed', icon: '', tone: 'info', className: '', tooltip: 'Completed', replaceValue: true, hideLabel: false,
});

assert.deepEqual(resolveTableCellBadge({status: 0}, {
  field: 'status',
  valueMap: {'0': 'Inactive'},
  toneMap: {'0': 'neutral'},
  replaceValue: true,
}), {
  label: 'Inactive', icon: '', tone: 'neutral', className: '', tooltip: 'Inactive', replaceValue: true, hideLabel: false,
});

assert.deepEqual(resolveTableCellBadge({status: 'APPLIED'}, {
  appearance: 'status', field: 'status', valueMap: {APPLIED: 'Applied'},
  toneMap: {APPLIED: 'success'}, replaceValue: true, hideLabel: true,
}), {
  label: 'Applied', icon: '', appearance: 'status', tone: 'success', className: '',
  tooltip: 'Applied', replaceValue: true, hideLabel: false,
});
assert.equal(resolveTableCellBadge({status: 'OTHER'}, {
  appearance: 'status', field: 'status', valueMap: {APPLIED: 'Applied'},
}), null, 'unknown status retains the original cell text instead of an empty chip');

assert.deepEqual(resolveTableCellBadge({validationAlert: 'Creative has validation errors'}, {
  field: 'validationAlert', icon: 'warning-sign', tone: 'danger', hideLabel: true,
}), {
  label: '', icon: 'warning-sign', tone: 'danger', className: '', tooltip: 'Creative has validation errors', replaceValue: false, hideLabel: true,
});

const styles = readFileSync(new URL('../Basic.css', import.meta.url), 'utf8');
assert.match(styles, /\.forge-table-cell-badges\s*\{[\s\S]*display:\s*inline-flex;[\s\S]*white-space:\s*nowrap/);
assert.match(styles, /\.forge-table-cell-badge\.is-danger,[\s\S]*color:\s*var\(--forge-status-danger-foreground,\s*#b42318\)/);

console.log('tableCellBadge ✓ conditionally resolves a generic row decoration');
