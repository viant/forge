import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolveDynamicDataSourceRef} from './dataSourceRef.js';

const context = {
    signals: {
        windowForm: {value: {periodView: 'month'}},
        input: {value: {periodView: 'today'}},
    },
};

const item = {
    dataSourceRef: 'fallback',
    dataSourceRefSelector: 'periodView',
    dataSourceRefSource: 'windowForm',
    dataSourceRefs: {today: 'performance_today', month: 'performance_month'},
};

assert.equal(resolveDynamicDataSourceRef(item, context), 'performance_month');
context.signals.windowForm.value.periodView = 'today';
assert.equal(resolveDynamicDataSourceRef(item, context), 'performance_today');
context.signals.windowForm.value.periodView = 'unknown';
assert.equal(resolveDynamicDataSourceRef(item, context), 'fallback');

const tableContainer = {
  dataSourceRef: 'advertiser_list',
  dataSourceRefSelector: 'mode',
  dataSourceRefSource: 'windowForm',
  dataSourceRefs: {all: 'advertiser_list', starred: 'advertiser_starred_list'},
};
context.signals.windowForm.value = {mode: 'starred'};
assert.equal(resolveDynamicDataSourceRef(tableContainer, context, tableContainer.dataSourceRef), 'advertiser_starred_list');

// Same synthetic window as the Swift and Android SDK selector tests.
const fixture = JSON.parse(readFileSync(new URL('../../testdata/table-source-binding/window.json', import.meta.url), 'utf8'));
const {content} = fixture.view;
const readings = content.containers.find(item => item.table);
for (const [interval, expected] of [['observed', 'measurements'], ['predicted', 'outlook'], ['unknown', 'measurements']]) {
    context.signals.windowForm.value = {display: {interval}};
    assert.equal(resolveDynamicDataSourceRef(readings, context, content.dataSourceRef), expected);
}
assert.equal(resolveDynamicDataSourceRef(readings, context), '');

console.log('dataSourceRef ✓ resolves one dynamic datasource contract for rendering and empty states');
