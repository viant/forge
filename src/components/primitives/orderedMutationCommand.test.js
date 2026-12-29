import {signal} from '@preact/signals-react';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {executeCommand, getCommandState, resetCommandState, resolveIndeterminateCommand} from './commandExecutor.js';
import {getDialogSignal} from '../../core/store/signals.js';
import {beginFileSelection, finishFileRead} from '../../runtime/formFileSelection.js';
import {captureDialogReview} from './reviewedScope.js';

const writer = (commandId, options) => ({commandId, dataSourceRef: commandId, ...options});
const stage = (id, options) => ({command: writer(id, options), cleanup: writer('undo_' + id)});
const ordered = (before, options) => writer('save', {before, serializationGroup: 'draft', ...options});

function fixture(handlers = {}) {
  const calls = [];
  const sources = new Map();
  const windowForm = {value: {ready: true}, peek() {return this.value;}};
  const context = {
    identity: {windowId: 'test'},
    signals: {windowForm},
    Context(ref) {
      if (!sources.has(ref)) {
        let input;
        sources.set(ref, {handlers: {dataSource: {
          setInputParameters(value) {input = value;},
          fetchCollection(options) {
            calls.push({ref, input, options});
            return Promise.resolve(handlers[ref] ? handlers[ref](options) : []);
          },
        }}});
      }
      return sources.get(ref);
    },
  };
  return {context, windowForm, calls};
}

test('omitted and empty before both accept an ordinary writer without rows', async () => {
  for (const options of [{}, {before: []}]) {
    const {context, calls} = fixture({save: () => undefined});
    const result = await executeCommand(context, writer('save', options), {base: 3});
    assert.equal(result.status, 'succeeded');
    assert.deepEqual(calls.map(call => call.input), [{base: 3}]);
    assert.equal(calls[0].options.result, undefined);
  }
});

test('steps expose only immutable invocation receipts and invoke each eligible writer once', async () => {
  const record = {id: 7};
  const {context, calls} = fixture({first: () => [record]});
  context.lookupHandler = () => ({extras}) => {
    record.id = 9;
    assert.equal(extras.steps.first.rows[0].id, 7);
    assert.ok(Object.isFrozen(extras.steps.first.rows[0]));
    assert.deepEqual(extras.steps.second.rows, []);
    return {firstId: extras.steps.first.rows[0].id};
  };
  const command = ordered([
    stage('first', {invocationParameter: 'RequestId'}), stage('second'),
    {...stage('skip'), when: {source: 'windowForm', field: 'skip', equals: true}},
  ], {prepare: 'finish', pendingState: {ready: false}, validateWhen: {source: 'windowForm', field: 'ready', equals: true}});
  const result = await executeCommand(context, command, {input: 1, steps: {fake: true}});
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(calls.map(call => call.ref), ['first', 'second', 'save']);
  assert.deepEqual(calls[0].input, {input: 1, RequestId: calls[0].options.invocationId});
  assert.deepEqual(calls[1].input, {input: 1});
  assert.deepEqual(calls[2].input, {firstId: 7});
  assert.equal(new Set(calls.map(call => call.options.invocationId)).size, 3);
});

test('a reviewed preparation checks its receipt and never invokes the final writer after rejection', async () => {
  const {context, calls, windowForm} = fixture({a: () => [{status: 'rejected', message: 'The file was rejected.'}]});
  const command = ordered([stage('a', {
    receiptWhen: {source: 'collection', field: '0.status', equals: 'ready'},
    rejectedWhen: {source: 'collection', field: '0.status', equals: 'rejected'},
  })], {reviewedScope: [{parameter: 'ownerId', source: 'windowForm', field: 'ownerId'}]});
  const dialogId = 'reviewed-stage';
  const props = {ownerId: 7};
  windowForm.value.ownerId = 7;
  context.authorization = {principal: {subject: 'member'}};
  context.metadata = {dialogs: [{id: dialogId, actions: [{mutationCommand: command}]}]};
  captureDialogReview(context, dialogId, props, props);
  getDialogSignal('testDialog' + dialogId).value = {open: true, props};
  for (const ref of ['a', 'save']) {
    const target = context.Context(ref).handlers.dataSource;
    const fetch = target.fetchCollection;
    target.fetchCollection = options => {
      if (options.admitWriter) {
        options.admitWriter();
        target.setInputParameters(options.parameters);
      }
      return fetch(options);
    };
    target.fetchCollection.supportsReviewedDispatch = true;
  }
  const result = await executeCommand(context, command, {}, {dialogId});
  assert.equal(result.status, 'failed');
  assert.equal(result.failedStepId, 'a');
  assert.match(result.error.message, /The file was rejected/);
  assert.deepEqual(calls.map(call => call.ref), ['a']);
  assert.equal(typeof calls[0].options.admitWriter, 'function');
});

test('definitive refusal compensates in reverse and preserves both causes', async () => {
  const primary = Object.assign(new Error('write conflict'), {status: 409});
  const secondary = new Error('cleanup denied');
  const {context, calls} = fixture({save: () => {throw primary;}, undo_b: () => {throw secondary;}});
  const command = ordered([stage('a'), stage('b')]);
  const result = await executeCommand(context, command);
  assert.deepEqual(calls.map(call => call.ref), ['a', 'b', 'save', 'undo_b', 'undo_a']);
  assert.equal(result.error, primary);
  assert.equal(result.warnings[0].error, secondary);
  assert.equal(result.warnings[0].commandId, 'undo_b');
  assert.equal(getCommandState(context, command).guarded, false);
});

test('unknown step preserves the group and the exact datasource lease until resolution', async () => {
  for (const unknown of [() => undefined, () => {throw Object.assign(new Error('request timed out'), {status: 408});}]) {
    const handlers = {b: unknown};
    const {context, calls} = fixture(handlers);
    const command = ordered([stage('a'), stage('b')]);
    const result = await executeCommand(context, command);
    assert.equal(result.status, 'indeterminate');
    assert.equal(result.failedStepId, 'b');
    assert.equal(result.accepted, true);
    assert.equal(getCommandState(context, command).writerStatus, 'not_invoked');
    assert.deepEqual(calls.map(call => call.ref), ['a', 'b']);
    assert.equal((await executeCommand(context, ordered([], {commandId: 'other'}))).status, 'group_busy');
    assert.equal((await executeCommand(context, writer('other', {dataSourceRef: 'b'}))).status, 'transport_busy');
    assert.ok(resolveIndeterminateCommand(context, command));
    handlers.b = () => [];
    assert.equal((await executeCommand(context, writer('other', {dataSourceRef: 'b'}))).status, 'succeeded');
  }
});

test('changed eligibility during asynchronous prepare prevents the final write', async () => {
  const {context, calls, windowForm} = fixture();
  context.lookupHandler = () => async () => {
    windowForm.value = {...windowForm.value, capacity: false};
    return {};
  };
  windowForm.value.capacity = true;
  const command = ordered([stage('a')], {prepare: 'prepare', validateWhen: {source: 'windowForm', field: 'capacity', equals: true}});
  assert.equal((await executeCommand(context, command)).status, 'invalid');
  assert.deepEqual(calls.map(call => call.ref), ['a', 'undo_a']);
});

test('a file selection during Stage supersedes Apply before its writer starts', async () => {
  let releaseStage;
  const staged = new Promise(resolve => {releaseStage = resolve;});
  const {context, calls} = fixture({stage: () => staged});
  const dialogId = 'staged-file';
  getDialogSignal('testDialog' + dialogId).value = {open: true, props: {record: 7}};
  const original = {attachment: {name: 'same.txt', data: 'AQ=='}};
  context.signals.form = {peek: () => original};
  let patchCalls = 0;
  context.handlers = {dataSource: {setEditedFormData() {patchCalls++;}}};
  context.lookupHandler = () => () => ({proof: 'example-proof'});
  const command = ordered([{command: writer('stage')}], {
    settledFormPatchSource: 'receipt', settledFormPatch: 'settle', settledFormPatchFields: ['attachment'],
    receiptWhen: {source: 'collection', field: '0.confirmed', equals: true},
  });
  const pending = executeCommand(context, command, {}, {dialogId});
  assert.deepEqual(calls.map(call => call.ref), ['stage']);
  const ticket = beginFileSelection(context, {dataField: 'attachment'});
  try {
    releaseStage([{confirmed: true}]);
    assert.equal((await pending).status, 'superseded');
    assert.deepEqual(calls.map(call => call.ref), ['stage']);
    assert.equal(patchCalls, 0);
    assert.deepEqual(context.signals.form.peek(), original);
  } finally {finishFileRead(ticket);}
});

test('an exact acknowledged receipt is discarded when another draft owns the dialog', async () => {
  const dialogId = 'replacement-receipt';
  const dialog = getDialogSignal('testDialog' + dialogId);
  dialog.value = {open: true, props: {record: 7}};
  const {context, calls} = fixture({save: () => {
    dialog.value = {open: true, props: {record: 9}};
    return [{key: 7}];
  }});
  let patchCalls = 0;
  context.handlers = {dataSource: {setEditedFormData() {patchCalls++;}}};
  context.lookupHandler = () => () => {patchCalls++; return {proof: 'example-proof'};};
  const command = writer('save', {
    settledFormPatchSource: 'receipt', settledFormPatch: 'settle', receiptIdentity: {field: 'key', generated: true},
  });
  const result = await executeCommand(context, command, {}, {dialogId});
  assert.equal(result.status, 'succeeded');
  assert.equal(getCommandState(context, command).writerStatus, 'succeeded');
  assert.deepEqual(calls.map(call => call.ref), ['save']);
  assert.equal(patchCalls, 0);
});

test('receipt settlement rejects incomplete or conflicting declarations before any writer is invoked', async () => {
  const dialogId = 'receipt-validation';
  getDialogSignal('testDialog' + dialogId).value = {open: true, props: {record: 7}};
  const base = {settledFormPatchSource: 'receipt', settledFormPatch: 'settle', receiptIdentity: {field: 'key', generated: true}};
  for (const [lifecycle, overrides] of [
    [{}, {dialogId}],
    [{dialogId}, {settledFormPatch: undefined}],
    [{dialogId}, {receiptIdentity: undefined}],
    [{dialogId}, {settledFormPatchFields: ['attachment', 'attachment']}],
    [{dialogId}, {settledFormPatchFields: ['attachment.name']}],
    [{dialogId}, {settledFormPatchSource: 'unsupported'}],
    [{dialogId}, {group: [{command: writer('other')}]}],
    [{dialogId}, {reconcile: {mode: 'refetch', dataSourceRef: 'read', verify: {
      idsParameter: 'keys', scope: [{field: 'parent', parameter: {name: 'parent', in: 'windowForm', location: 'parent'}}],
    }}}],
  ]) {
    const {context, calls} = fixture();
    context.handlers = {dataSource: {setEditedFormData() {}}};
    const result = await executeCommand(context, writer('save', {...base, ...overrides}), {}, lifecycle);
    assert.equal(result.accepted, false);
    assert.equal(result.status, 'failed');
    assert.deepEqual(calls, []);
  }
});

test('root confirmation cancellation and unavailable confirmation run no writers', async () => {
  const {context, calls} = fixture();
  const command = ordered([stage('a')], {confirm: 'Save?'});
  assert.equal((await executeCommand(context, command)).status, 'confirmation_unavailable');
  assert.equal((await executeCommand(context, command, {}, {confirm: async () => false})).status, 'cancelled');
  assert.deepEqual(calls, []);
});

test('a known save stays successful when the original dialog is replaced during dispatch', async () => {
  const dialog = getDialogSignal('testDialogeditor');
  dialog.value = {open: true, props: {record: 4}};
  const {context, calls, windowForm} = fixture({save: () => {
    dialog.value = {open: true, props: {record: 9}};
    return [{id: 7}];
  }});
  const command = ordered([stage('a')], {successState: {saved: true}, refresh: [{dataSourceRef: 'list'}]});
  const result = await executeCommand(context, command, {}, {dialogId: 'editor'});
  assert.equal(result.status, 'succeeded');
  assert.equal(result.warnings.length, 1);
  assert.equal(windowForm.value.saved, undefined);
  assert.deepEqual(calls.map(call => call.ref), ['a', 'save']);
});

test('failed snapshot releases serialization before a new attempt', async () => {
  const {context} = fixture();
  const command = ordered([stage('a')]);
  assert.equal((await executeCommand(context, command, {uncloneable() {}})).status, 'failed');
  assert.equal((await executeCommand(context, command)).status, 'succeeded');
});

test('cleanup receipt predicate checks only its invocation and preserves the original failure', async () => {
  const receiptWhen = {any: [
    {source: 'collection', field: '0.removed', equals: true},
    {source: 'collection', field: '0.data.removed', equals: true},
  ]};
  for (const [rows, acknowledged] of [
    [[{removed: true}], true], [[{data: {removed: true}}], true], [[{removed: false}], false],
    [[{}], false], [[], false], [[{removed: 'true'}], false],
  ]) {
    const conflict = Object.assign(new Error('save conflicted'), {status: 409});
    const {context, calls} = fixture({save: () => {throw conflict;}, undo_b: () => rows});
    context.Context('undo_b').signals = {collection: {peek: () => [{removed: true}]}};
    const second = stage('b');
    second.cleanup.receiptWhen = receiptWhen;
    const command = ordered([stage('a'), second]);
    const result = await executeCommand(context, command);
    assert.equal(result.status, 'failed');
    assert.equal(result.error, conflict);
    assert.deepEqual(result.warnings.map(w => w.commandId), acknowledged ? [] : ['undo_b']);
    assert.deepEqual(calls.map(c => c.ref), ['a', 'b', 'save', 'undo_b', 'undo_a']);
  }
});

test('an invalid receipt scope is rejected before any side effect', async () => {
  for (const rule of [
    {source: 'windowForm', field: 'ready', equals: true},
    {source: 'collection', dataSourceRef: 'other', field: '0.removed', equals: true},
    {any: []},
  ]) {
    const {context, calls} = fixture();
    const entry = stage('a');
    entry.cleanup.receiptWhen = rule;
    assert.equal((await executeCommand(context, ordered([entry]))).accepted, false);
    assert.deepEqual(calls, []);
  }
});

test('clearFormFields acts on unchanged submitted fields only, with or without preparation steps', async () => {
  for (const before of [undefined, [], [stage('a')]]) {
    for (const ending of ['success', 'failed', 'unknown', 'reopened', 'cancelled', 'invalid']) {
      const submitted = {name: 'original'}, replacement = {name: 'newer'};
      const form = {file: submitted, files: [submitted], replaced: submitted, kept: 1};
      const dialog = getDialogSignal('testDialogclear');
      dialog.value = {open: true, props: {owner: 1}};
      const handlers = {save: () => {
        signal.value = {...signal.value, replaced: replacement, kept: 2};
        if (ending === 'reopened') dialog.value = {open: true, props: {owner: 2}};
        if (ending === 'failed') throw Object.assign(new Error('rejected'), {status: 422});
        return ending === 'unknown' ? undefined : [];
      }};
      const {context, calls} = fixture(handlers);
      const signal = {value: form, peek() {return this.value;}};
      context.signals.form = signal;
      let updates = 0;
      context.handlers = {dataSource: {setEditedFormData({values}) {signal.value = values; updates++;}}};
      const command = writer('save', {before, clearFormFields: ['file', 'files', 'replaced', 'unset'],
        ...(ending === 'cancelled' ? {confirm: 'Save?'} : {}),
        ...(ending === 'invalid' ? {validateWhen: {source: 'windowForm', field: 'ready', equals: false}} : {})});
      const result = await executeCommand(context, command, {}, {dialogId: 'clear', confirm: async () => false});
      const cleared = ['success', 'failed'].includes(ending);
      assert.equal(updates, cleared ? 1 : 0);
      assert.equal(signal.value.file, cleared ? null : submitted);
      assert.deepEqual(signal.value.files, cleared ? [] : [submitted]);
      assert.equal('unset' in signal.value, false);
      if (['cancelled', 'invalid'].includes(ending)) assert.deepEqual(calls, []);
      else {
        assert.equal(signal.value.replaced, replacement);
        assert.equal(signal.value.kept, 2);
      }
      if (ending === 'unknown') assert.equal(result.status, 'indeterminate');
    }
  }
});

test('pre-dispatch refusal retains submitted fields', async () => {
  const {context} = fixture();
  context.signals.form = {peek: () => ({file: 'submitted'})};
  let edits = 0;
  context.handlers = {dataSource: {setEditedFormData() {edits++;}}};
  context.Context('save').handlers.dataSource.fetchCollection = () => false;
  const result = await executeCommand(context, writer('save', {clearFormFields: ['file']}));
  assert.equal(result.accepted, false);
  assert.equal(edits, 0);
});

test('a close observer can recheck its scope after awaiting a dismissal hook', async () => {
  const {context, calls} = fixture();
  const dialog = getDialogSignal('testDialogeditor');
  dialog.value = {open: true, props: {id: 1}};
  let entered, resume;
  const waiting = new Promise(resolve => {entered = resolve;});
  const gate = new Promise(resolve => {resume = resolve;});
  let closed = false;
  const pending = executeCommand(context, writer('save'), {}, {dialogId: 'editor',
    closeOnSuccess: async current => {
      entered();
      await gate;
      if (current()) closed = true;
    }});
  await waiting;
  dialog.value = {open: true, props: {id: 1}};
  resume();
  assert.equal((await pending).status, 'succeeded');
  assert.equal(closed, false);
  assert.equal(calls.length, 1);
});

test('root and preparation receipts distinguish a confirmed write, rejection and unknown outcome', async () => {
  const condition = (field, equals) => ({source: 'collection', field, equals});
  const options = {receiptWhen: condition('0.accepted', true), rejectedWhen: condition('0.rejected', true)};
  for (const position of ['single', 'root', 'step']) {
    for (const [rows, status] of [
      [[{accepted: true, rejected: false}], 'succeeded'],
      [[{accepted: true, rejected: true, message: 'Rejected by producer'}], 'failed'],
      [[{accepted: false, rejected: false}], 'indeterminate'],
      [[{accepted: true}], 'indeterminate'],
      [[], 'indeterminate'],
      [[false], 'indeterminate'],
    ]) {
      const checked = position === 'step' ? 'verify' : 'save';
      const {context, calls, windowForm} = fixture({[checked]: () => rows});
      context.Context(checked).signals = {collection: {value: [{accepted: true, rejected: false}]}};
      const before = position === 'single' ? [] : [stage('first')];
      if (position === 'step') before.push(stage(checked, options));
      const command = ordered(before, {
        ...(position === 'step' ? {} : options), successState: {saved: true},
        refresh: [{dataSourceRef: 'refresh'}],
      });
      const result = await executeCommand(context, command);
      assert.equal(result.status, status, position);
      assert.equal(windowForm.value.saved, status === 'succeeded' ? true : undefined);
      assert.equal(calls.some(c => c.ref === 'refresh'), status === 'succeeded');
      assert.equal(calls.find(c => c.ref === checked).options.result, 'orderedRecords');
      assert.equal(calls.some(c => c.ref === 'undo_first'), status === 'failed' && position !== 'single');
      if (position === 'step') assert.equal(calls.some(c => c.ref === 'save'), status === 'succeeded');
      if (status === 'failed') assert.equal(result.error.message, 'Rejected by producer');
      if (status === 'indeterminate') {
        assert.equal(getCommandState(context, command).retryAllowed, false);
        assert.equal((await executeCommand(context, command)).status, 'suppressed');
      }
    }
  }
});

test('a missing receipt field cannot become proof through negation, while an explicit null is present', async () => {
  const missing = {source: 'collection', field: '0.other', notEquals: 'no'};
  const present = {source: 'collection', field: '0.flag', equals: null};
  for (const [rule, status] of [[missing, 'indeterminate'], [{not: missing}, 'indeterminate'],
      [{all: [missing, present]}, 'indeterminate'], [{any: [missing, present]}, 'succeeded'], [present, 'succeeded']]) {
    const {context} = fixture({save: () => [{flag: null}]});
    assert.equal((await executeCommand(context, writer('save', {receiptWhen: rule}))).status, status);
  }
});

test('writer numeric bounds require a finite JSON number in the receipt', async () => {
  const atLeastZero = {source: 'collection', field: '0.count', gte: 0};
  for (const [count, expected] of [[0, 'succeeded'], [2, 'succeeded'], [null, 'indeterminate'], ['2', 'indeterminate'], [false, 'indeterminate']]) {
    const {context} = fixture({save: () => [{count}]});
    assert.equal((await executeCommand(context, writer('save', {receiptWhen: atLeastZero}))).status, expected);
    if (expected === 'indeterminate') {
      const other = fixture({save: () => [{count}]});
      assert.equal((await executeCommand(other.context, writer('save', {receiptWhen: {not: atLeastZero}}))).status, expected);
    }
  }
});

test('invalid receipt predicates fail before writing', async () => {
  const scoped = {source: 'collection', field: '0.success', equals: true};
  for (const command of [
    writer('save', {rejectedWhen: scoped}),
    ordered([stage('a', {rejectedWhen: scoped})]),
    ordered([{command: writer('a'), cleanup: writer('undo', {receiptWhen: scoped, rejectedWhen: scoped})}]),
    writer('save', {receiptWhen: {source: 'form', field: '0.success', equals: true}}),
    writer('save', {receiptWhen: {source: 'collection', field: '0.success', unsupported: true}}),
    writer('save', {receiptWhen: {source: 'collection', field: '0.success', equals: true, exists: true}}),
  ]) {
    const {context, calls} = fixture();
    assert.equal((await executeCommand(context, command)).accepted, false);
    assert.deepEqual(calls, []);
  }
});

test('confirmed receipt from a replaced footer skips form, window and owner refresh effects', async () => {
  const dialog = getDialogSignal('testDialogqualified');
  dialog.value = {open: true, props: {record: 1}};
  const {context, calls, windowForm} = fixture({save: () => {
    dialog.value = {open: true, props: {record: 2}};
    return [{accepted: true}];
  }});
  context.signals.form = {value: {done: false}, peek() {return this.value;}};
  context.handlers = {dataSource: {setEditedFormData: ({values}) => {context.signals.form.value = values;}}};
  const command = writer('save', {
    receiptWhen: {source: 'collection', field: '0.accepted', equals: true},
    successFormState: {done: true}, successState: {saved: true}, refresh: [{dataSourceRef: 'owner'}],
  });
  try {
    const result = await executeCommand(context, command, {}, {dialogId: 'qualified'});
    assert.equal(result.status, 'succeeded');
    assert.equal(context.signals.form.value.done, false);
    assert.equal(windowForm.value.saved, undefined);
    assert.deepEqual(calls.map(call => call.ref), ['save']);
  } finally {dialog.value = {open: false};}
});

test('matching submitted identities uses final parameters and the exact invocation rows', async () => {
  const receiptIdentity = {field: 'key', submittedRows: 'body.items', submittedField: 'entity.key'};
  for (const [ids, expected] of [
    [[8, 7], 'succeeded'], [[7], 'indeterminate'], [[7, 7], 'indeterminate'],
    [[7, 99], 'indeterminate'], [[7, 8, 9], 'indeterminate'], [['7', 8], 'indeterminate'],
    [[null, 8], 'indeterminate'], [[true, 8], 'indeterminate'], [[], 'indeterminate'],
  ]) {
    for (const preparation of [false, true]) {
      const ref = preparation ? 'stage' : 'save';
      const {context, calls} = fixture({[ref]: () => ids.map(key => ({key}))});
      context.lookupHandler = () => () => ({body: {items: [{entity: {key: 7}}, {entity: {key: 8}}]}});
      const checked = writer(ref, {receiptIdentity, prepare: 'resolve', successState: preparation ? undefined : {saved: true}});
      const command = preparation ? ordered([{command: checked}]) : checked;
      const result = await executeCommand(context, command, {body: {items: [{entity: {key: 99}}]}});
      assert.equal(result.status, expected);
      assert.equal(calls.length, preparation && expected === 'succeeded' ? 2 : 1);
      assert.equal(context.signals.windowForm.value.saved, !preparation && expected === 'succeeded' ? true : undefined);
    }
  }
});

test('invalid submitted identities are rejected before transport; generated receipt requires one identity', async () => {
  for (const values of [[], [true], [null], [' '], [2.5], [2 ** 53], [1, 1]]) {
    const {context, calls} = fixture();
    await executeCommand(context, writer('save', {receiptIdentity: {field: 'id', submittedRows: 'items'}}), {items: values.map(id => ({id}))});
    assert.equal(calls.length, 0);
  }
  for (const [rows, expected] of [[[{key: 'created'}], 'succeeded'], [[{key: 27}], 'succeeded'],
    [[{key: 0}], 'succeeded'], [[{key: null}], 'indeterminate'], [[{}, {key: 1}], 'indeterminate'], [[], 'indeterminate']]) {
    const {context} = fixture({save: () => rows});
    assert.equal((await executeCommand(context, writer('save', {receiptIdentity: {generated: true, field: 'key'}}))).status, expected);
  }
  const {context} = fixture({save: () => [{rejected: true}]});
  const command = writer('save', {receiptIdentity: {generated: true, field: 'key'}, rejectedWhen: {source:'collection',field:'0.rejected',equals:true}});
  assert.equal((await executeCommand(context, command)).status, 'failed');
});

test('a transport cannot replace the submitted identity set while it owns the request', async () => {
  const {context, calls} = fixture({save: () => {
    calls[0].input.items[0].key = 'replacement';
    return [{key: 'replacement'}];
  }});
  const result = await executeCommand(context, writer('save', {receiptIdentity: {submittedRows:'items', field:'key'}}),
    {items:[{key:'original'}]});
  assert.equal(result.status, 'indeterminate');
  assert.equal(calls.length, 1);
});

test('a generated invocation parameter cannot replace a verified row collection', async () => {
  const {context, calls} = fixture({save: () => [{id: 1}]});
  const command = writer('save', {invocationParameter: 'items', receiptIdentity: {field: 'id', submittedRows: 'items'}});
  const outcome = await executeCommand(context, command, {items: [{id: 1}]});
  assert.notEqual(outcome.status, 'succeeded');
  assert.equal(calls.length, 0);
});

const orderedFiles = JSON.parse(readFileSync(new URL('../../../testdata/table-source-binding/ordered-files.json', import.meta.url)));

function fileFixture(reject = 'insert') {
  const {context, calls} = fixture();
  const form = signal({cover: {data: 'YQ=='}, insert: {data: 'Yg=='}, title: 'Title'});
  const authorization = signal({subject: 'user'});
  Object.assign(context.signals, {form, authorization, input: signal({parent: 1}), selection: signal([1])});
  context.handlers = {dataSource: {peekFormData: () => form.peek(), setEditedFormData: ({values}) => {form.value = values;}}};
  const pick = dataField => finishFileRead(beginFileSelection(context, {dataField}));
  pick('cover');
  pick('insert');
  const scenario = {reject, container: 'books', calls, form, context, pick};
  context.lookupHandler = name => ({extras}) => {
    if (name === 'Library.prepareSave') return {receipts: extras.steps};
    const field = name === 'Library.prepareCover' ? 'cover' : 'insert';
    return {field, file: form.peek()[field], container: scenario.container};
  };
  for (const ref of ['upload', 'save']) {
    const target = context.Context(ref).handlers.dataSource;
    target.fetchCollection = async options => {
      scenario.beforeDispatch?.(options.parameters);
      options.admitWriter();
      const name = options.parameters.field || ref;
      calls.push({name, options});
      if (scenario.reject === name) {
        scenario.reject = null;
        throw Object.assign(new Error('Rejected'), {status: 422});
      }
      await scenario.afterDispatch?.(name);
      return [{ok: !scenario.badReceipt, key: name}];
    };
    target.fetchCollection.supportsReviewedDispatch = true;
  }
  scenario.run = (command = orderedFiles, lifecycle = {}) => executeCommand(context, command, {}, lifecycle);
  return scenario;
}

test('a definitive failure retries only the unconfirmed uploads with the original verified rows and invocation', async () => {
  for (const fail of ['insert', 'save']) {
    const f = fileFixture(fail);
    const before = f.form.peek();
    assert.equal((await f.run()).status, 'failed');
    assert.equal(f.form.peek(), before);
    assert.equal((await f.run()).status, 'succeeded');
    assert.deepEqual(f.calls.map(c => c.name), ['cover', 'insert', fail, 'save']);
    const {coverUpload} = f.calls.at(-1).options.parameters.receipts;
    assert.equal(coverUpload.invocationId, f.calls[0].options.invocationId);
    assert.deepEqual(coverUpload.rows, [{ok: true, key: 'cover'}]);
    assert.deepEqual(f.form.peek(), {cover: null, insert: null, title: 'Title'});
    f.form.value = before;
    assert.equal((await f.run()).status, 'succeeded');
    assert.deepEqual(f.calls.slice(-3).map(c => c.name), ['cover', 'insert', 'save']);
  }
});

test('a failed file sequence is scoped to the unchanged draft, file revision, request and presentation', async () => {
  const roundTrip = signal => { const first = signal.peek(); signal.value = {}; signal.value = first; };
  for (const change of [
    f => roundTrip(f.form),
    f => roundTrip(f.context.signals.input),
    f => roundTrip(f.context.signals.authorization),
    f => roundTrip(f.context.signals.selection),
    f => f.pick('cover'),
    f => {f.container = 'archive';},
    f => {f.token = {};},
    f => resetCommandState(f.context, orderedFiles),
  ]) {
    const f = fileFixture();
    f.token = {};
    assert.equal((await f.run(orderedFiles, {presentationToken: f.token})).status, 'failed');
    change(f);
    assert.equal((await f.run(orderedFiles, {presentationToken: f.token})).status, 'succeeded');
    assert.deepEqual(f.calls.map(c => c.name), ['cover', 'insert', 'cover', 'insert', 'save'], String(change));
  }
});

test('file edits before admission or during upload prevent all later writes and preserve replacement files', async () => {
  for (const phase of ['beforeDispatch', 'afterDispatch']) {
    const f = fileFixture(null);
    f[phase] = () => f.pick('cover');
    assert.notEqual((await f.run()).status, 'succeeded');
    assert.equal(f.calls.length, phase === 'beforeDispatch' ? 0 : 1);
    assert.ok(f.form.peek().cover);
  }
  const f = fileFixture(null);
  f.afterDispatch = name => {if (name === 'save') f.pick('cover');};
  assert.equal((await f.run()).status, 'succeeded');
  assert.ok(f.form.peek().cover);
  assert.equal(f.form.peek().insert, null);
});

test('unconfirmed uploads guard retry until resolved and never supply receipts to the next attempt', async () => {
  const f = fileFixture(null);
  f.afterDispatch = name => {f.badReceipt = name === 'insert';};
  assert.equal((await f.run()).status, 'indeterminate');
  assert.equal((await f.run()).status, 'suppressed');
  assert.equal(resolveIndeterminateCommand(f.context, orderedFiles), true);
  f.afterDispatch = null;
  f.badReceipt = false;
  assert.equal((await f.run()).status, 'succeeded');
  assert.deepEqual(f.calls.map(c => c.name), ['cover', 'insert', 'cover', 'insert', 'save']);
});

test('unsafe reuse definitions reject before the first upload', async () => {
  for (const change of [
    c => {c.before[0].reuseReceiptForFile = 'file.path';},
    c => {c.before[0].reuseReceiptForFile = 'insert';},
    c => {c.clearFormFields = ['insert'];},
    c => {delete c.before[0].command.receiptWhen;},
    c => {c.before[0].cleanup = writer('cleanup');},
  ]) {
    const f = fileFixture();
    const command = structuredClone(orderedFiles);
    change(command);
    assert.equal((await f.run(command)).status, 'failed');
    assert.equal(f.calls.length, 0);
  }
});

test('only the command’s own window state transitions preserve the draft across attempts', async () => {
  const command = {...orderedFiles, pendingState: {busy: true}, errorState: {busy: false}};
  for (const changeOwner of [false, true]) {
    const f = fileFixture();
    f.context.signals.windowForm = signal({id: 12});
    assert.equal((await f.run(command)).status, 'failed');
    assert.deepEqual(f.context.signals.windowForm.peek(), {id: 12, busy: false});
    if (changeOwner) f.context.signals.windowForm.value = {id: 13, busy: false};
    assert.equal((await f.run(command)).status, 'succeeded');
    assert.equal(f.calls.filter(c => c.name === 'cover').length, changeOwner ? 2 : 1);
  }
});

test('a new principal using a facade for the same form cannot consume another actor’s receipt', async () => {
  const f = fileFixture();
  delete f.context.signals.authorization;
  f.context.signals.control = signal({});
  f.context.authorization = {subject: 'first'};
  assert.equal((await f.run()).status, 'failed');
  const next = {...f.context, authorization: {subject: 'second'}};
  assert.equal((await executeCommand(next, orderedFiles)).status, 'succeeded');
  assert.equal(f.calls.filter(c => c.name === 'cover').length, 2);
});

const guardedFailure = JSON.parse(readFileSync(new URL('../../../testdata/table-source-binding/failure-handler.json', import.meta.url)));

function failureFixture(override = {}) {
  const {context, calls} = fixture();
  const command = {...guardedFailure, pendingState:{busy:true}, errorState:{busy:false}, indeterminateState:{busy:false, unknown:true}, ...override};
  const dialogId = 'review-save', props = {OwnerId:7};
  const dialog = getDialogSignal('testDialog' + dialogId);
  const run = {calls, context, command, dialog, events:[], error:Object.assign(new Error('private transport detail'), {status:422})};
  context.metadata = {dialogs:[{id:dialogId,actions:[{mutationCommand:command}]}]};
  const auth = signal({principal:{subject:'member'}});
  const form = signal({title:'original'}), windowForm = signal({OwnerId:7});
  Object.assign(context.signals, {windowForm, authorization:auth, form});
  context.actions = {Library:{failed: event => {
    run.events.push(event);
    return run.handler?.(event);
  }}};
  captureDialogReview(context, dialogId, props, props);
  dialog.value = {open:true, props};
  const save = context.Context('save').handlers.dataSource;
  save.fetchCollection = Object.assign(async options => {
    run.before?.();
    options.admitWriter();
    calls.push({ref:'save'});
    await run.pending?.();
    if (run.error) throw run.error;
    return run.rows;
  }, {supportsReviewedDispatch:true});
  context.Context('books').handlers.dataSource.fetchCollection = async options => {
    calls.push({ref:'books', options});
    await run.refresh?.();
  };
  run.submit = () => executeCommand(context, command, {}, {
    dialogId, closeOnFailure:current => { if (current()) dialog.value = {open:false}; },
  });
  return run;
}

test('failure actions receive typed evidence only and request a declared read without replaying the write', async () => {
  for (const status of [400, 422, 401, 403, 409, 503]) {
    const f = failureFixture();
    const retry = status === 400 || status === 422;
    Object.assign(f.error, {status, code:'example', body:{private:true}});
    f.handler = ({result}) => ({state:{edit:retry}, refresh:!retry, close:result.httpStatus === 409});
    const response = await f.submit();
    assert.equal(response.status, status === 503 ? 'indeterminate' : 'failed');
    assert.equal(response.error, f.error);
    assert.equal(f.events.length, 1);
    const {result, context, form} = f.events[0];
    assert.deepEqual(result, {commandId:'save', invocationId:response.invocationId, status:response.status, httpStatus:status, code:'example'});
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(form));
    assert.equal(context.handlers, undefined);
    assert.equal(context.lookupHandler, undefined);
    assert.equal(f.context.signals.windowForm.peek().busy, false);
    assert.equal(f.context.signals.windowForm.peek().edit, retry);
    assert.deepEqual(f.calls.map(c => c.ref), retry ? ['save'] : ['save','books']);
    if (!retry) assert.equal(f.calls[1].options.cache.bypassCache, true);
    assert.equal(f.dialog.peek().open, status !== 409);
    if (status === 503) {
      assert.equal((await f.submit()).status,'suppressed');
      assert.equal(resolveIndeterminateCommand(f.context, f.command), true);
    }
  }
});

test('a rejected receipt can report its code while malformed receipts remain guarded', async () => {
  for (const row of [{ok:false, code:'declined'}, {}, {ok:true}]) {
    const f = failureFixture({rejectedWhen:{source:'collection',field:'0.ok',equals:false}});
    f.error = null;
    f.rows = [row];
    const response = await f.submit();
    assert.equal(response.status, row.ok === true ? 'succeeded' : row.ok === false ? 'failed' : 'indeterminate');
    assert.equal(f.events.length, row.ok === true ? 0 : 1);
    if (row.ok !== true) {
      assert.equal(f.events[0].result.httpStatus, null);
      assert.equal(f.events[0].result.code, row.code ?? null);
    }
    if (response.status === 'indeterminate') resolveIndeterminateCommand(f.context, f.command);
  }
});

test('pre-dispatch changes, cancellation, restored authorization and stale drafts never run failure actions', async () => {
  for (const mode of ['before','canceled','actor','owner','closed','replaced','form']) {
    const f = failureFixture();
    f.handler = () => ({state:{unwanted:true}, refresh:true, close:true});
    const {windowForm, authorization, form} = f.context.signals;
    if (mode === 'before') f.before = () => { windowForm.value = {OwnerId:8}; };
    if (mode === 'canceled') f.error = new DOMException('Canceled','AbortError');
    f.pending = () => {
      if (mode === 'closed') f.dialog.value = {open:false};
      if (mode === 'replaced') f.dialog.value = {open:true,props:{OwnerId:7}};
      const source = {actor:authorization, owner:windowForm, form}[mode];
      if (source) {
        const before = source.peek();
        source.value = {};
        source.value = before;
      }
    };
    const response = await f.submit();
    assert.equal(f.events.length,0,mode);
    assert.equal(f.calls.length,mode === 'before' ? 0 : 1,mode);
    assert.equal(windowForm.peek().unwanted,undefined);
    if (response.status === 'indeterminate') resolveIndeterminateCommand(f.context, f.command);
  }
});

test('callback, refresh and close failures are secondary and an in-flight failure refresh retains serialization', async () => {
  for (const handler of [() => {throw new Error('bad hook');}, () => ({refresh:'yes'}), () => Promise.resolve({refresh:true}), () => ({state:{'x.y':1}})]) {
    const f = failureFixture();
    f.handler = handler;
    const result = await f.submit();
    assert.equal(result.error, f.error);
    assert.equal(result.warnings[0].stage, 'failureHandler');
    assert.equal(f.calls.length, 1);
    assert.equal(f.context.signals.windowForm.peek().busy, false);
  }
  const f = failureFixture();
  const secondary = new Error('read failed');
  f.handler = () => ({refresh:true,close:true});
  f.refresh = async () => {
    assert.equal((await f.submit()).status, 'suppressed');
    throw secondary;
  };
  const result = await executeCommand(f.context, f.command, {}, {dialogId:'review-save', closeOnFailure:()=>{throw new Error('close failed');}});
  assert.equal(result.error,f.error);
  assert.deepEqual(result.warnings.map(w => w.stage), ['refresh','close']);
  assert.equal(result.warnings[0].error,secondary);
  assert.equal(f.calls.length,2);
});

test('failure actions reject malformed declarations before writer admission', async () => {
  for (const override of [
    {failureHandler:'save'}, {failureHandler:'Library.missing'}, {reviewedScope:undefined},
    {receiptWhen:undefined}, {refresh:[{dataSourceRef:'save'}]},
    {refresh:[{dataSourceRef:'books'},{dataSourceRef:'books'}]},
    {refresh:[{dataSourceRef:'books',afterDialogAction:'dismiss'}]},
    {before:[stage('first')]}, {recovery:{dataSourceRef:'books',parameter:'id'}},
  ]) {
    const f = failureFixture(override);
    assert.equal((await f.submit()).accepted, false);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.events, []);
  }
});

test('only the declared refresh may clear the original selection and continue to close', async () => {
  for (const mode of ['confirmed','rejected','new selection']) {
    const f = failureFixture({refresh:[{dataSourceRef:'books', clearSelection:true, bypassCache:true}]});
    const owner = f.context.Context('books');
    const selection = signal({selection:[{id:7}]});
    owner.identity = {windowId:'test',dataSourceRef:'books'};
    owner.signals = {selection};
    owner.handlers.dataSource.resetSelection = () => {selection.value = {selection:[]};};
    f.dialog.peek().props.context = owner;
    if (mode === 'confirmed') {
      f.error = null;
      f.rows = [{ok:true}];
    }
    if (mode === 'new selection') f.pending = () => {selection.value = {selection:[{id:8}]};};
    f.handler = () => ({refresh:true,close:true});
    const close = current => {if (current()) f.dialog.value = {open:false};};
    const result = await executeCommand(f.context, f.command, {}, {dialogId:'review-save',closeOnSuccess:close,closeOnFailure:close});
    if (mode === 'new selection') {
      assert.deepEqual(selection.peek().selection,[{id:8}]);
      assert.equal(f.dialog.peek().open,true);
      assert.deepEqual(f.calls.map(c => c.ref),['save']);
      assert.deepEqual(f.events,[]);
    } else {
      assert.equal(result.status,mode === 'confirmed' ? 'succeeded' : 'failed');
      assert.deepEqual(selection.peek().selection,[]);
      assert.equal(f.dialog.peek().open,false);
      assert.deepEqual(f.calls.map(c => c.ref), ['save','books']);
    }
  }
});

const selectionRefresh = JSON.parse(readFileSync(new URL('../../../testdata/table-source-binding/selection-refresh.json', import.meta.url)));

function refreshFixture(command = selectionRefresh) {
  const f = failureFixture(command);
  const reader = f.context.Context('books');
  const selection = signal({selection:[{id:1},{id:2}]});
  reader.identity = {windowId:'test', dataSourceRef:'books'};
  reader.signals = {selection};
  const handler = reader.handlers.dataSource;
  const read = handler.fetchCollection;
  let page = 3;
  Object.assign(handler, {
    setSelected:next => {selection.value = next;},
    resetSelection:() => {selection.value = {selection:[]};},
    getPage:() => page,
    setPage:next => { page = next; },
    fetchCollection:options => read({...options,page}),
  });
  f.dialog.peek().props.context = reader;
  f.rows = [{ok:true}];
  f.error = null;
  f.handler = () => ({refresh:true});
  return Object.assign(f,{selection,page:handler.getPage});
}

test('a held write removes only submitted typed IDs and reloads page one once on success', async () => {
  for (const status of [200,409,503]) for (const scalar of [true,false]) {
    const command = structuredClone(selectionRefresh);
    const spec = command.refresh[0];
    if (!scalar) spec.clearSubmittedSelection = {field:'id',submittedRows:'records',submittedField:'book.id'};
    const f = refreshFixture(command);
    if (status !== 200) f.error = Object.assign(new Error('save error'),{status});
    const submitted = scalar ? {Ids:[1,2]} : {records:[{book:{id:1}},{book:{id:2}}]};
    f.pending = () => {
      submitted.Ids?.push(3);
      f.selection.value = {selection:[{id:2},{id:3},{id:'1'}]};
    };
    const result = await executeCommand(f.context, f.command, submitted, {dialogId:'review-save'});
    assert.equal(result.status, status === 200 ? 'succeeded' : status === 409 ? 'failed' : 'indeterminate');
    assert.deepEqual(f.calls.map(call => call.ref),['save','books']);
    const refresh = f.calls[1].options;
    assert.equal(refresh.page,status === 200 ? 1 : 3);
    assert.equal(refresh.cache.bypassCache,true);
    assert.ok(refresh.invocationId);
    assert.deepEqual(f.selection.peek().selection,[{id:3},{id:'1'}]);
    if (status === 503) assert.equal(resolveIndeterminateCommand(f.context, f.command),true);
  }
});

test('invalid submission proof and changes before admission prevent both requests', async () => {
  for (const mode of ['missing','duplicate','selection','actor','owner','sameReader','clearBoth','generated','duplicateRead']) {
    const command = structuredClone(selectionRefresh);
    const spec = command.refresh[0];
    if (mode === 'clearBoth') spec.clearSelection = true;
    if (mode === 'generated') spec.clearSubmittedSelection = {field:'id',generated:true};
    if (mode === 'sameReader') command.reviewedScope.push({parameter:'ids',dataSourceRef:'books',source:'selection',field:'selection'});
    if (mode === 'duplicateRead') command.refresh.push({dataSourceRef:'books'});
    const f = refreshFixture(command);
    if (mode === 'selection') f.before = () => {f.selection.value = {selection:[{id:2}]};};
    if (mode === 'actor') f.before = () => {f.context.signals.authorization.value = {};};
    if (mode === 'owner') f.before = () => {f.context.signals.windowForm.value = {OwnerId:10};};
    const input = {Ids:mode === 'missing' ? [] : mode === 'duplicate' ? [1,1] : [1,2]};
    const result = await executeCommand(f.context, f.command, input, {dialogId:'review-save'});
    assert.equal(result.accepted,false,mode);
    assert.equal(f.calls.length,0,mode);
    assert.equal(f.page(),3);
  }
});
