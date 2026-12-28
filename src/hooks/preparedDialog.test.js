import assert from 'node:assert/strict';
import test from 'node:test';
import {signal} from '@preact/signals-react';
import {getDialogSignal, getMetadataSignal, removeSignalsForKey} from '../core/store/signals.js';
import {useWindowHandlers} from './window.js';
import {useControlEvents, useToolbarControlEvents} from './event.js';
import {openPreparedSelection} from '../components/primitives/prepareSelection.js';

let counter = 0;
function fixture(t, toolbar = false) {
  const windowId = 'read-first-' + ++counter;
  t.after(() => removeSignalsForKey(windowId));
  const dialog = getDialogSignal(windowId + 'Dialogedit');
  const windowForm = signal({OwnerId: [7], option: false});
  const auth = signal({principal: {subject: 'first'}});
  const metadata = {
    dataSource: {owner: {}, choices: {cardinality: 'object', selectors: {data: 'data'}}, draft: {}},
    dialogs: [{id: 'edit', dataSourceRef: 'draft', fetchOnOpen: false}],
  };
  getMetadataSignal(windowId).value = metadata;
  const spec = {owner: {dataSourceRef: 'owner', identityField: 'id', parameter: 'OwnerId'},
    dataSourceRef: 'choices', prepare: 'Sample Editor.prepare', pendingField: 'busy', errorField: 'notice'};
  const execution = {handler: 'window.openPreparedDialog', args: ['edit'], event: 'onClick', prepareRead: spec};
  const item = {type: 'button', id: 'start', disabledWhen: {source: 'windowForm', field: 'busy', equals: true}, on: [execution]};
  const handlers = useWindowHandlers(windowId);
  const f = {spec, metadata, execution, windowForm, dialog, auth, handlers, item, requests: [], calls: 0};
  const parent = f.parent = {input: signal({}), collection: signal([{id: 7, name: 'First'}]), control: signal({loaded: true})};
  const target = f.reader = {input: signal({}), collection: signal([]), control: signal({loaded: false})};
  const source = {signals: target, identity: {dataSourceId: windowId + '-choices'}, handlers: {dataSource: {
    setInputParameters: parameters => { target.input.value = {parameters}; },
    setCollection: rows => { target.collection.value = rows; },
    fetchRecords: async args => {
      f.requests.push(args);
      return f.load ? f.load(args) : {data: {options: []}};
    },
  }}};
  const context = f.context = {identity: {windowId, dataSourceRef: 'owner', dataSourceId: windowId + '-owner'},
    signals: {...parent, windowForm, authorization: auth}, metadata, handlers: {window: handlers},
    Context: ref => ({owner: context, choices: source})[ref],
    lookupHandler(name) {
      if (name === 'window.openPreparedDialog') return handlers.openPreparedDialog;
      if (name === 'Sample Editor.prepare') return args => { f.calls++; return f.prepare(args); };
      throw Error('unexpected action');
    }};
  f.prepare = ({owner, context: ctx}) => {
    assert.equal(ctx.handlers, undefined);
    assert.notEqual(ctx.signals.windowForm.peek().busy, true);
    assert.equal(ctx.authorization.principal.subject, 'first');
    owner.name = 'Detached';
    return {inputs: {body: {ids: [owner.id], option: ctx.signals.windowForm.peek().option}},
      parameters: {OwnerId: owner.id, limit: 0, label: null}};
  };
  f.click = (toolbar ? useToolbarControlEvents : useControlEvents)(context, [item]).start.events.onClick;
  return f;
}

for (const toolbar of [true, false]) test('ordinary ' + (toolbar ? 'toolbar' : 'form') + ' click publishes an object before opening and passes ordinary parameters', async t => {
  const f = fixture(t, toolbar);
  let finish;
  f.load = () => new Promise(resolve => { finish = resolve; });
  const first = f.click();
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.requests[0].parameters, {body: {ids: [7], option: false}});
  assert.equal(f.requests[0].cache.bypassCache, true);
  assert.equal(f.windowForm.peek().busy, true);
  assert.deepEqual(f.reader.input.peek(), {});
  assert.ok(!f.dialog.peek().open);
  assert.equal((await f.click()).status, 'suppressed');
  assert.equal((await openPreparedSelection(f.context, {dialogId: 'edit', prepareSelection: {}}, () => true)).status, 'suppressed');
  const stop = f.dialog.subscribe(state => {
    if (state.open) assert.deepEqual(f.reader.collection.peek(), [{options: []}]);
  });
  finish({data: {options: []}});
  assert.equal((await first).status, 'opened');
  assert.deepEqual(f.dialog.peek().args, {OwnerId: 7, limit: 0, label: null});
  assert.equal(f.reader.control.peek().loaded, true);
  assert.deepEqual(f.reader.input.peek().parameters, f.requests[0].parameters);
  assert.equal(f.windowForm.peek().busy, false);
  assert.equal(f.parent.collection.peek()[0].name, 'First');
  assert.equal(f.calls, 2);
  assert.equal((await f.click()).status, 'invalid');
  assert.equal(f.requests.length, 1);
  stop();
  f.handlers.closeDialog({dialogId: 'edit'});
  f.load = () => ({data: [{options: [1]}]});
  assert.equal((await f.click()).status, 'opened');
  assert.equal(f.requests.length, 2);
  assert.notEqual(f.requests[0].invocationId, f.requests[1].invocationId);
});

test('suppressed, stale, mismatched and asynchronous preparations cannot dispatch a read', async t => {
  for (const change of [
    f => { f.prepare = () => null; }, f => { f.prepare = () => false; },
    f => { f.prepare = async () => ({}); },
    f => { f.prepare = () => ({inputs: {}, parameters: {OwnerId: 8}}); },
    f => { f.parent.control.value = {loaded: true, stale: true}; },
    f => { f.windowForm.value = {OwnerId: [9]}; },
    f => { f.parent.collection.value = [{id: 7}, {id: 8}]; },
    f => { f.metadata.dataSource.choices.cardinality = 'collection'; },
    f => { f.item.disabled = true; },
  ]) {
    const f = fixture(t);
    change(f);
    assert.notEqual((await f.click()).status, 'opened');
    assert.equal(f.requests.length, 0);
    assert.ok(!f.dialog.peek().open);
  }
});

test('malformed or deferred results do not replace the reader or open the dialog', async t => {
  for (const body of [null, {data: null}, {data: []}, {data: [null]}, {data: [{}, {}]}, {data: false}, {rows: null, cache: {hit: true}}]) {
    const f = fixture(t);
    f.load = () => body;
    assert.equal((await f.click()).status, 'failed');
    assert.deepEqual(f.reader.collection.peek(), []);
    assert.equal(f.windowForm.peek().busy, false);
    assert.ok(!f.dialog.peek().open);
  }
});

test('a rejected read preserves its error through strict execution and permits a fresh attempt', async t => {
  const f = fixture(t);
  const failure = Object.assign(new Error('Access expired'), {status: 403});
  f.load = () => { throw failure; };
  await assert.rejects(f.click.operate(), cause => cause === failure);
  assert.ok(f.windowForm.peek().notice);
  assert.equal(f.windowForm.peek().busy, false);
  assert.deepEqual(f.reader.collection.peek(), []);
  assert.ok(!f.dialog.peek().open);
  f.load = null;
  assert.equal((await f.click()).status, 'opened');
  assert.equal(f.windowForm.peek().notice, '');
  assert.equal(f.requests.length, 2);
});

test('a stale response cannot publish into a new scope, even with a non-cancellable transport', async t => {
  for (const replace of [
    f => { f.parent.collection.value = [{id: 7}]; },
    f => { f.parent.control.value = {loaded: true, loading: true}; },
    f => { const a = f.auth.peek(); f.auth.value = {}; f.auth.value = a; },
    f => { f.parent.input.value = {parameters: {Id: [9]}}; },
    f => { f.windowForm.value = {...f.windowForm.peek(), OwnerId: 8}; },
    f => { f.windowForm.value = {...f.windowForm.peek(), option: true}; },
    f => { f.windowForm.value = {...f.windowForm.peek(), OwnerId: '7'}; },
    f => { f.dialog.value = {open: false}; },
    f => { f.reader.control.value = {inactive: true}; },
    f => { f.reader.input.value = {parameters: {query: 2}}; },
    f => { f.dialog.value = {open: true, props: {}}; },
    f => { getMetadataSignal(f.context.identity.windowId).value = {...f.metadata}; },
    f => { removeSignalsForKey(f.context.identity.windowId); },
  ]) {
    const f = fixture(t);
    let finish;
    f.load = () => new Promise(resolve => { finish = resolve; });
    const pending = f.click();
    replace(f);
    finish({data: {name: 'obsolete'}});
    assert.equal((await pending).status, 'superseded', String(replace));
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.reader.collection.peek(), []);
    assert.ok(!f.dialog.peek().args);
  }
});

test('external cancellation reaches transport and does not surface as denial', async t => {
  const f = fixture(t);
  const abort = new AbortController();
  f.load = ({signal}) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const pending = f.handlers.openPreparedDialog({context: f.context, execution: f.execution, item: f.item, signal: abort.signal});
  abort.abort();
  const result = await pending;
  assert.equal(result.status, 'cancelled');
  assert.equal(result.error, abort.signal.reason);
  assert.equal(f.windowForm.peek().busy, false);
  assert.equal(f.windowForm.peek().notice, '');
  assert.ok(!f.dialog.peek().open);
});
