import {expect, it} from 'vitest';
import {signal} from '@preact/signals-react';
import {executeCommand, getCommandState} from './commandExecutor.js';
import {getDialogSignal, removeSignalsForKey} from '../../core/store/signals.js';

let serial = 0;
function fixture({change, keyed = true, promise = true, alias = false, compound = false, prepare} = {}) {
    const windowId = `synced-form-${++serial}`, dialogId = 'edit';
    const dialog = getDialogSignal(`${windowId}Dialog${dialogId}`);
    dialog.value = {open: true, props: {}};
    const saved = compound ? {id: 'north_east', group: 'one', name: 'Saved'} : {id: 7, name: 'Saved'};
    const submitted = {...saved, name: 'Changed'};
    const uniqueKey = keyed ? [{field: 'id'}] : [];
    if (compound) uniqueKey.push({field: 'group'});
    const source = {identity: {windowId, dataSourceId: `${windowId}DSrecord`, dataSourceRef: 'record'},
        dataSource: {uniqueKey},
        signals: {control: signal({}), form: signal(submitted), formStatus: signal({dirty: true}),
            collection: signal([saved]), selection: signal({selected: saved, rowIndex: 0}),
            authorization: signal({principal: {subject: 'first-account'}})},
        handlers: {dataSource: {getUniqueKeyValue: row => compound ? [row.id, row.group].join('_') : row.id}},
        lookupHandler: name => name === 'Example.prepare' ? prepare : undefined};
    let writes = 0, closes = 0;
    const writer = {signals: {control: signal({}), collection: signal([submitted])}, handlers: {dataSource: {
        setInputParameters() {}, fetchCollection() {writes++; return Promise.resolve([submitted]);},
    }}};
    const reader = {...source, identity: {...source.identity, ...(alias ? {dataSourceId: `${windowId}DSalias`} : {})},
        handlers: {dataSource: {fetchCollection(options) {
            expect(Boolean(options.formSynchronization)).toBe(!alias);
            if (change === 'authority') source.signals.authorization.value = {principal: {subject: 'second-account'}};
            let row = submitted;
            if (change === 'record') row = {id: 8, name: 'Other'};
            if (compound) row = {id: 'north', group: 'east_one', name: 'Other'};
            source.signals.collection.value = [row];
            source.signals.selection.value = {selected: row, rowIndex: 0};
            source.signals.form.value = change === 'newer draft' ? {id: 7, name: 'Newer draft'} : row;
            source.signals.formStatus.value = {dirty: change === 'newer draft'};
            return promise ? Promise.resolve() : undefined;
        }}}};
    source.Context = ref => ref === 'writer' ? writer : reader;
    const command = {commandId: 'save-record', dataSourceRef: 'writer', synchronizeForm: true,
        refresh: [{dataSourceRef: alias ? 'alias' : 'record'}], ...(prepare ? {prepare: 'Example.prepare'} : {})};
    const run = () => executeCommand(source, command, {}, {dialogId, isPresent: () => true,
        closeOnSuccess: current => {if (current()) {closes++;dialog.value = {...dialog.peek(), open: false};}}});
    return {source, command, run, writes: () => writes, closes: () => closes,
        state: () => getCommandState(source, command), cleanup: () => removeSignalsForKey(windowId)};
}

it('accepts only the acknowledged same-record form refresh', async () => {
    const f = fixture();
    try {
        expect((await f.run()).status).toBe('succeeded');
        expect(f.writes()).toBe(1);expect(f.closes()).toBe(1);
        expect(f.state().warnings).toEqual([]);
    } finally {f.cleanup();}
});

it.each([
    ['same record', {}, true],
    ['new authority', {change:'authority'}, false],
    ['new selection', {change:'record'}, false],
    ['newer draft', {change:'newer draft'}, false],
    ['unkeyed reader', {keyed:false}, false],
    ['different datasource', {alias:true}, false],
    ['unacknowledged refresh', {promise:false}, false],
])('standalone exact receipt with %s', async (_, options, synchronized) => {
    const f = fixture(options);
    const command = {...f.command, receiptIdentity: {field: 'id', submittedRows: 'rows'}};
    try {
        const result = await executeCommand(f.source, command, {rows: [{id: 7}]});
        expect(result.status).toBe('succeeded');
        expect(f.writes()).toBe(1);
        expect(f.closes()).toBe(0);
        expect(getCommandState(f.source, command).syncStatus).toBe(synchronized ? 'succeeded' : 'partial_failure');
        if (options.change === 'newer draft') expect(f.source.signals.form.peek().name).toBe('Newer draft');
    } finally {f.cleanup();}
});

it.each(['authority', 'record', 'newer draft'])('retains the live %s guard after a successful writer', async change => {
    const f = fixture({change});
    try {
        expect((await f.run()).status).toBe('succeeded');
        expect(f.writes()).toBe(1);expect(f.closes()).toBe(0);
        if (change === 'newer draft') expect(f.source.signals.form.peek().name).toBe('Newer draft');
    } finally {f.cleanup();}
});

it('does not accept a different submitted ID as proof of a standalone selection refresh', async () => {
    const f = fixture();
    const command = {...f.command, receiptIdentity: {field: 'id', submittedRows: 'rows'}};
    const writer = f.source.Context('writer').handlers.dataSource;
    writer.fetchCollection = () => Promise.resolve([{id: 8}]);
    try {
        const result = await executeCommand(f.source, command, {rows: [{id: 8}]});
        expect(result.status).toBe('succeeded');
        expect(getCommandState(f.source, command).syncStatus).toBe('partial_failure');
    } finally {f.cleanup();}
});

it.each([{keyed: false}, {promise: false}, {alias: true}, {compound: true}])('keeps exact snapshots without unambiguous native reader proof: %j', async options => {
    const f = fixture(options);
    try {
        await f.run();
        expect(f.writes()).toBe(1);expect(f.closes()).toBe(0);
    } finally {f.cleanup();}
});

it('keeps the full pre-write selection snapshot through asynchronous preparation', async () => {
    let finish;
    const f = fixture({prepare: () => new Promise(resolve => {finish = resolve;})});
    try {
        const running = f.run();
        for (let n = 0; n < 20 && !finish; n++) await Promise.resolve();
        expect(finish).toBeTypeOf('function');
        f.source.signals.selection.value = {selected: {id: 7, name: 'External change'}, rowIndex: 0};
        finish({});await running;
        expect(f.writes()).toBe(0);expect(f.closes()).toBe(0);
    } finally {f.cleanup();}
});
