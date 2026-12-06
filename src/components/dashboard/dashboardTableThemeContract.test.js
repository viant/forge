import assert from 'node:assert/strict';
import fs from 'node:fs';

const styles = fs.readFileSync(new URL('./Dashboard.css', import.meta.url), 'utf8');
const basicStyles = fs.readFileSync(new URL('../table/Basic.css', import.meta.url), 'utf8');
const component = fs.readFileSync(new URL('./DashboardTableContent.jsx', import.meta.url), 'utf8');
const theme = fs.readFileSync(new URL('../../packs/blueprint/theme.css', import.meta.url), 'utf8');

for (const role of [
    'surface',
    'muted-surface',
    'header-surface',
    'hover-surface',
    'border',
    'text',
    'muted-text',
    'link',
    'link-hover',
    'focus',
    'control-surface',
    'control-border',
    'control-text',
    'caption-size',
    'caption-line-height',
    'small-size',
    'small-line-height',
    'numeric-variant',
]) {
    assert.ok(theme.includes(`--forge-dashboard-table-${role}:`), `missing dashboard table role: ${role}`);
}

assert.match(styles, /var\(--forge-dashboard-table-header-surface(?:\s*,|\))/);
assert.match(styles, /background:\s*var\(--forge-dashboard-table-hover-surface(?:\s*,|\))/);
assert.match(styles, /var\(--forge-dashboard-table-border(?:\s*,|\))/);
assert.match(styles, /font\-variant\-numeric:\s*var\(--forge-dashboard-table-numeric-variant(?:\s*,|\))/);
assert.match(styles, /var\(--forge-dashboard-table-caption-size(?:\s*,|\))/);
assert.match(styles, /var\(--forge-dashboard-table-small-line-height(?:\s*,|\))/);
assert.match(styles, /var\(--forge-dashboard-table-control-border(?:\s*,|\))/);
assert.match(styles, /var\(--forge-dashboard-table-control-surface(?:\s*,|\))/);
assert.match(styles, /var\(--forge-dashboard-table-control-text(?:\s*,|\))/);
assert.match(styles, /line\-height:\s*var\(--forge-dashboard-table-small-line-height(?:\s*,|\))/);
assert.match(styles, /\.forge-dashboard-table th\s*\{[^}]*vertical-align:\s*var\(--forge-table-cell-vertical-align(?:\s*,[^)]*)?\)/s);
assert.match(styles, /\.forge-dashboard-table td\s*\{[^}]*vertical-align:\s*var\(--forge-table-cell-vertical-align(?:\s*,[^)]*)?\)/s);
assert.match(styles, /\.forge-editable-collection__table th\s*\{[^}]*vertical-align:\s*var\(--forge-table-cell-vertical-align(?:\s*,[^)]*)?\)/s);
assert.match(styles, /\.forge-editable-collection__table td\s*\{[^}]*vertical-align:\s*var\(--forge-table-cell-vertical-align(?:\s*,[^)]*)?\)/s);
assert.match(basicStyles, /\.basic-table-wrapper table th,\s*\.basic-table-wrapper table td\s*\{[^}]*vertical-align:\s*var\(--forge-table-cell-vertical-align(?:\s*,[^)]*)?\)/s);
assert.match(component, /var\(--forge-dashboard-table-link(?:\s*,|\))/);
assert.match(component, /var\(--forge-status-danger-foreground(?:\s*,|\))/);

console.log('dashboard table semantic theme contract passed');

const {documentTableLayout, documentTableColumns} = await import('./documentTable.js');
const columns = [{key: 'name', flex: true, minWidth: 240}, {key: 'id', width: 88}, {key: 'amount', width: 104}, {key: 'notes', editor: false}];
const presentation = {variant: 'document', rowDetails: {field: 'notes'}};
const visible = documentTableColumns(columns, presentation);
assert.deepEqual(visible.map(column => column.key), ['name', 'id', 'amount']);
assert.deepEqual(documentTableLayout(visible, {hasRowActions: true}), {columnWidths: [null, 88, 104], actionsWidth: 56, selectionWidth: 0, minWidth: 488, horizontallyScrollable: true});
assert.throws(() => documentTableColumns(columns, {variant: 'document', rowDetails: {field: 'name'}}), /read-only column/);
assert.throws(() => documentTableColumns(columns, {variant: 'invented'}), /Unsupported table/);
assert.equal(documentTableColumns(columns), columns, 'Legacy metadata remains unchanged');
const generatedColumns = [{key:'recordId',kind:'dimension'}, {key:'recordName',kind:'dimension'}, {key:'count',kind:'measure'}];
const generatedLayout = documentTableLayout(generatedColumns);
assert.equal(generatedLayout.intrinsic, true, 'Unconfigured display columns size to rendered content');
assert.deepEqual(generatedLayout.columnWidths, [null, null, null]);
assert.equal(generatedLayout.minWidth, 216);
const prose = 'A longer note needs room for a readable line on a phone or in a narrow panel.';
const contentLayout = documentTableLayout(generatedColumns, {rows:[{recordId:'A'.repeat(1000),recordName:prose,count:12}]});
assert.deepEqual(contentLayout.intrinsicMinimums, [72,160,72], 'Prose receives room while an unbroken identifier keeps its normal column minimum');
const selectable = documentTableLayout(generatedColumns, {multiSelect:true, hasRowActions:true});
assert.equal(selectable.intrinsic, true);
assert.equal(selectable.minWidth, 216 + 42 + 56);
assert.equal(documentTableLayout([{key:'name',minWidth:144},{key:'status'}]).intrinsic, undefined);
assert.deepEqual(documentTableLayout([{width:90}, {}, {width:96}]).columnWidths, [90,null,96], 'Authored widths remain fixed when an automatic track fills the rest');
assert.deepEqual(documentTableLayout(generatedColumns.map((column,index)=>({...column,flex:index===0}))).columnWidths, [null,112,112], 'Authored flexible columns keep priority');
const flexible = documentTableLayout([112, 84, 84].map(minWidth => ({flex: true, minWidth})));
assert.equal(flexible.minWidth, 280);
assert.deepEqual(flexible.columnWidths, ['40%', '30%', '30%']);
const documentStyles = fs.readFileSync(new URL('./documentTable.css', import.meta.url), 'utf8');
for (const role of ['body', 'label', 'metadata']) for (const property of ['family', 'size', 'weight', 'line-height', 'letter-spacing']) {
    assert.ok(documentStyles.includes(`--forge-type-${role}-${property}`), `Document table must consume all ${role} properties`);
}
assert.doesNotMatch(documentStyles, /(?:IBM Plex|Example|Viant|!important|#[a-z][\w-]*\s+[.{])/i);
assert.match(documentStyles, /100cqw/);
console.log('document table authored order, flexible width, read-only detail and role contracts passed');
