import assert from 'node:assert/strict';
import test from 'node:test';
import {signal} from '@preact/signals-react';
import {getMetadataSignal, getDialogSignal} from '../../core/store/signals.js';
import {executeCommand, getCommandState} from './commandExecutor.js';

const command = {
  commandId: 'apply', dataSourceRef: 'save', prepare: 'Editor.prepare',
  prepareRead: {dataSourceRef: 'items', parameters: [
    {name: 'Id', from: 'draft:form', location: 'ids', to: 'items:parameters'},
    {name: 'scope', default: 'original'},
    {name: 'active', default: true, to: 'items'},
  ]},
};
let sequence = 0;
function fixture() {
  const identity = {windowId: 'prepare-read-' + (++sequence), dataSourceRef: 'draft'};
  const form = signal({ids: [8], expected: 'A', title: 'edited'}), actor = signal({subject: 'editor'});
  const metadata = {dataSource: {items: {service: {method: 'POST'}, selectors: {data: 'data'}}}};
  const revision = getMetadataSignal(identity.windowId);
  revision.value = metadata;
  const dialog = getDialogSignal(identity.windowId + 'Dialogedit');
  const reads = [], writes = [];
  const f = {
    read: async () => ({data: [{id: 8, title: 'A'}]}),
    dispatch: async () => {},
    prepare: ({parameters, extras}) => {
      const [row] = extras.prepareRead.rows;
      if (row?.title !== form.peek().expected) throw new Error('Record changed before Save.');
      return {...parameters, items: [{id: row.id, title: form.peek().title}]};
    },
  };
  const writer = Object.assign(async options => {
    await f.dispatch();
    options.admitWriter();
    writes.push(options.parameters);
    f.afterWrite?.();
    return {data: [{id: 8}]};
  }, {supportsReviewedDispatch: true});
  const source = (handlers, signals = {}) => ({signals, handlers: {dataSource: handlers}});
  const draft = source({getFormData: () => form.peek(), peekFormData: () => form.peek()}, {form});
  const items = source({fetchRecords: async options => {
    reads.push(options);
    return f.read(options);
  }});
  const save = source({setInputParameters() { assert.fail('writer parameters must be scoped'); }, fetchCollection: writer});
  const selection = signal({selection: [{id: 8}]});
  const context = {...draft, metadata, identity, signals: {form, authorization: actor, selection, windowForm: signal({})},
    Context: ref => ({draft, items, save})[ref], lookupHandler: () => f.prepare};
  dialog.value = {open: true, props: {context}};
  const run = (overrides = {}, lifecycle = {}, extras = {}) => executeCommand(context, {...command, ...overrides}, extras, {dialogId: 'edit', ...lifecycle});
  return {f, metadata, form, actor, dialog, revision, selection, reads, writes, context, run};
}
test('a confirmed single writer uses the scoped fresh rows exactly once', async () => {
  const x = fixture();
  const canceled = await x.run({confirm: 'Apply?'}, {confirm: async () => false});
  assert.equal(canceled.status, 'cancelled');
  assert.equal(x.reads.length, 0);
  const result = await x.run({}, {}, {prepareRead: {rows: [{id: 42}]}});
  assert.equal(result.status, 'succeeded');
  assert.equal(x.reads.length, 1);
  assert.deepEqual(x.reads[0].parameters, {Id: [8], scope: 'original', active: true});
  assert.deepEqual(x.reads[0].cache, {bypassCache: true});
  assert.ok(x.reads[0].invocationId);
  assert.deepEqual(x.writes, [{items: [{id: 8, title: 'edited'}]}]);
});
test('stale, failed, malformed and superseded reads never dispatch; the command can retry', async () => {
  for (const scenario of ['changed row','reader rejection','malformed','draft','actor','selection','metadata','dialog','before transport']) {
    const x = fixture(), original = x.f.read;
    x.f.read = async () => {
      if (scenario === 'changed row') return {data: [{id: 8, title: 'newer'}]};
      if (scenario === 'reader rejection') throw new Error('Reader unavailable.');
      if (scenario === 'malformed') return {};
      if (scenario === 'draft') x.form.value = {...x.form.peek(), title: 'new draft'};
      if (scenario === 'actor') x.actor.value = {subject: 'other'};
      if (scenario === 'selection') x.selection.value = {selection: [{id: 9}]};
      if (scenario === 'metadata') x.revision.value = {...x.metadata};
      if (scenario === 'dialog') x.dialog.value = {open: true, props: {context: x.context, other: true}};
      return original();
    };
    if (scenario === 'before transport') x.f.dispatch = async () => { x.form.value = {...x.form.peek(), title: 'replacement'}; };
    const r = await x.run();
    assert.equal(r.accepted, false, scenario);
    assert.equal(x.writes.length, 0, scenario);
    const state = getCommandState(x.context, command);
    assert.equal(state.writerStatus, 'not_invoked', scenario);
    assert.equal(state.retryAllowed, true, scenario);
    assert.equal(state.guarded, false, scenario);
    x.f.read = original;
    x.f.dispatch = async () => {};
    assert.equal((await x.run()).status, 'succeeded', scenario);
  }
});
test('a timed-out read aborts and cannot resume a stale write', async () => {
  const x = fixture();
  let releaseRead;
  x.f.read = () => new Promise(resolve => { releaseRead = resolve; });
  const result = await x.run({timeoutMs: 1000});
  assert.equal(result.accepted, false);
  assert.equal(x.reads[0].signal.aborted, true);
  assert.equal(getCommandState(x.context, command).writerStatus, 'not_invoked');
  assert.equal(getCommandState(x.context, command).retryAllowed, true);
  releaseRead({data: [{id: 8, title: 'A'}]});
  await Promise.resolve();
  assert.equal(x.writes.length, 0);
});
test('an optional read cannot become an unreviewed ordered or group writer', async () => {
  for (const invalid of [
    {prepare: ''}, {prepareRead: {dataSourceRef: 'save'}}, {prepareRead: {dataSourceRef: 'missing'}},
    {before: [{command: {commandId: 'stage', dataSourceRef: 'stage'}}]},
  ]) {
    const x = fixture();
    const result = await x.run(invalid);
    assert.equal(result.accepted, false);
    assert.equal(x.reads.length, 0);
    assert.equal(x.writes.length, 0);
  }
});

test('an admitted writer can update its selection without losing the acknowledgement', async () => {
  const x = fixture();
  x.f.afterWrite = () => { x.selection.value = {selection: []}; };
  assert.equal((await x.run()).status, 'succeeded');
  assert.equal(x.writes.length, 1);
});
