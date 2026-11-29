import assert from 'node:assert/strict';
import {test} from 'node:test';

import {useWindowHandlers} from '../hooks/window.js';
import {
    clearDeniedDataSourceState, clearProtectedWindowState,
    getControlSignal, getFormSignal, getFormStatusSignal, removeSignalsForKey
} from '../core/store/signals.js';

function deferred() {
    let resolve, reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    return {promise, resolve, reject};
}

const verified = {status: 'verified', accept: true};
const warning = message => ({status: 'warning', accept: false, confirmationRequired: true, warnings: [message]});

let nextFixture = 0;
function fixture(t, {multiple = true, spec: overrides} = {}) {
    const windowId = 'GroupVerificationTest' + ++nextFixture;
    const sourceId = windowId + 'Editor';
    const readerId = windowId + 'Reader';
    const form = getFormSignal(sourceId);
    const formStatus = getFormStatusSignal(sourceId);
    const windowForm = getFormSignal(windowId + ':windowForm');
    const windowControl = getControlSignal(windowId);
    const requests = [{mode: 'url', url: 'first'}, {mode: 'xml', xml: 'second'}];
    form.value = {record: 1, requests};
    const fetches = [];
    const arrivals = [];
    function arrival(index) {
        arrivals[index] ??= deferred();
        return arrivals[index];
    }
    const dialogs = [];
    const writes = [];
    const decisions = [];
    const editor = {identity: {dataSourceId: sourceId}, signals: {form, formStatus}, handlers: {
        dataSource: {setFormData({values}) { writes.push(values); form.value = values; }}
    }};
    const reader = {identity: {dataSourceId: readerId}, handlers: {dataSource: {fetchRecords(input) {
        const result = deferred();
        fetches.push({...input, ...result});
        arrival(fetches.length - 1).resolve();
        return result.promise;
    }}}};
    const messages = {pending: 'pending', required: 'required', confirm: 'confirm', failed: 'failed', invalid: 'invalid'};
    const spec = {form: 'editor', reader: 'reader', parameter: 'request', record: 'record',
        request: 'request', result: 'result', state: 'check', retries: {url: 2}, retryBy: 'mode',
        messages, delay: 0, identity: ['mode', 'url', 'xml'], multipleRequests: multiple, ...overrides};
    const handlers = useWindowHandlers(windowId);
    const context = {
        Context: name => name === 'editor' ? editor : reader,
        signals: {windowForm, windowControl},
        metadata: {resourceModels: {fieldVerification: {fields: {check: {default: spec}}}}},
        lookupHandler: name => name === 'request'
            ? ({form}) => multiple ? form.requests : form.requests?.[0]
            : ({response, request}) => { decisions.push(request); return response; },
        handlers: {window: {...handlers, openDialog() {
            const result = deferred();
            dialogs.push(result);
            return result.promise;
        }}}
    };
    const invoke = (op, input) => handlers[op + 'ConfiguredField']({context, key: 'check', ...input});
    t.after(() => {
        invoke('invalidate');
        removeSignalsForKey(windowId);
    });
    return {windowId, readerId, invoke, fetches, dialogs, writes, decisions, form, formStatus, windowForm, requests,
        waitForFetch: index => arrival(index).promise};
}

test('deduplicates in-flight blur, runs each existing reader request, and owns one review', async t => {
    const f = fixture(t);
    assert.equal(f.invoke('validate'), 'required');
    const pending = [f.invoke('verify'), f.invoke('verify')];
    assert.equal(f.invoke('validate'), 'pending');
    assert.deepEqual(f.fetches.map(({parameters}) => parameters), [{request: f.requests[0]}]);
    f.fetches[0].resolve(warning('retry ignored'));
    await f.waitForFetch(1);
    assert.deepEqual(f.fetches.map(call => call.parameters.request), [f.requests[0], f.requests[0]]);
    f.fetches[1].resolve(warning('first warning'));
    await f.waitForFetch(2);
    f.fetches[2].resolve(warning('second warning'));
    assert.deepEqual(await Promise.all(pending), [true, true]);
    assert.deepEqual(f.decisions, [f.requests[0], ...f.requests]);
    assert.equal(f.windowForm.peek().checkWarnings, 'first warning second warning');
    assert.equal(f.invoke('validate'), 'confirm');
    const review = f.invoke('review');
    assert.equal(await f.invoke('verify'), true);
    assert.equal(f.fetches.length, 3, 'an open confirmation retains its completed group');
    assert.equal(f.dialogs.length, 1);
    f.dialogs[0].resolve({acknowledged: true});
    assert.equal(await review, true);
    assert.equal(f.invoke('validate'), '');
    assert.equal(f.invoke('validate', {values: {record: 1, requests: [...f.requests].reverse()}}), 'required');
    assert.equal(f.invoke('validate', {values: {record: 2, requests: f.requests}}), 'required');
    assert.equal(f.invoke('validate', {values: {record: 1, requests: [{...f.requests[0], xml: null}, f.requests[1]]}}), 'required');
    assert.equal(f.writes.length, 0);
});

test('one synchronous cancellation belongs to one grouped review until a new verify', async t => {
    const f = fixture(t, {spec: {retries: {}}});
    const verified = f.invoke('verify');
    f.fetches[0].resolve(warning('first'));
    await f.waitForFetch(1);
    f.fetches[1].resolve(warning('second'));
    await verified;
    f.dialogs[0].resolve({acknowledged: false});
    assert.equal(await f.invoke('review'), false);
    assert.equal(await f.invoke('review'), false);
    assert.equal(f.dialogs.length, 1);
    assert.equal(f.invoke('validate'), 'confirm');
});

test('a live grouped submit can receive the original cancellation while blur uses safe feedback', async t => {
    const f = fixture(t);
    const cause = Object.assign(new Error('fixture cancelled'), {name: 'AbortError'});
    const submission = f.invoke('verify', {propagateCancellation: true});
    const blur = f.invoke('verify');
    f.fetches[0].reject(cause);
    await assert.rejects(submission, error => error === cause);
    assert.equal(await blur, false);
    assert.equal(f.invoke('validate'), 'Verification cancelled.');
    assert.equal(f.fetches.length, 1);
});

test('blocks confirmed warning groups when a member fails', async t => {
    const f = fixture(t, {spec: {retries: {}}});
    const work = f.invoke('verify');
    f.fetches[0].resolve(warning('reviewable'));
    await f.waitForFetch(1);
    f.fetches[1].resolve({status: 'error', accept: false, errors: ['blocked']});
    assert.equal(await work, false);
    assert.equal(f.invoke('validate'), 'blocked');
    assert.equal(f.dialogs.length, 0);
});

test('rejects stale reports and acknowledgments after source, form generation, or actor changes', async t => {
    const f = fixture(t, {spec: {retries: {}}});
    const obsolete = f.invoke('verify');
    f.form.value = {...f.form.peek(), requests: [{mode: 'xml', xml: 'new'}]};
    assert.equal(f.fetches[0].signal.aborted, true);
    f.fetches[0].resolve(verified);
    assert.equal(await obsolete, false);
    assert.equal(f.decisions.length, 0);
    assert.equal(f.invoke('validate'), 'required');

    const newDraft = f.invoke('verify');
    f.fetches[1].resolve(warning('requires review'));
    assert.equal(await newDraft, true);
    const review = f.invoke('review');
    f.formStatus.value = {...f.formStatus.peek(), version: 1};
    f.dialogs[0].resolve({acknowledged: true});
    assert.equal(await review, false);
    assert.equal(f.invoke('validate'), 'required');

    const oldActor = f.invoke('verify');
    clearProtectedWindowState(f.windowId);
    f.fetches[2].resolve(warning('old actor'));
    assert.equal(await oldActor, false);
    assert.equal(f.dialogs.length, 1);
    assert.equal(f.decisions.length, 1);
});

test('malformed groups fail closed without probing, and empty groups require no work', async t => {
    const f = fixture(t);
    for (const requests of [[f.requests[0], {...f.requests[0]}], [{}], f.requests[0]]) {
        f.form.value = {record: 1, requests};
        assert.equal(f.invoke('validate'), 'invalid');
        assert.equal(await f.invoke('verify'), false);
    }
    f.form.value = {record: 1, requests: []};
    assert.equal(f.invoke('validate'), '');
    assert.equal(await f.invoke('verify'), false);
    assert.equal(f.fetches.length, 0);
});

test('a denied reader scope cannot start a later group member or leave an admissible receipt', async t => {
    const f = fixture(t);
    const pending = f.invoke('verify');
    clearDeniedDataSourceState(f.readerId, new Error('denied'));
    f.fetches[0].resolve(verified);
    assert.equal(await pending, false);
    assert.equal(f.decisions.length, 0);
    assert.equal(f.fetches.length, 1);
    assert.equal(f.invoke('validate'), 'required');
});

test('singleton still verifies one request and writes the configured output', async t => {
    const f = fixture(t, {multiple: false, spec: {resultField: 'derived', outputSource: 'url'}});
    const work = f.invoke('verify');
    f.fetches[0].resolve({...verified, fieldValue: 'value'});
    assert.equal(await work, true);
    assert.equal(f.invoke('validate'), '');
    assert.equal(f.invoke('output', {record: 1, source: 'first'}), 'value');
    assert.equal(f.writes[0].derived, 'value');
    assert.equal(f.fetches.length, 1);
});

test('an opted-in reachability check reuses a positive result only in its original scope', async t => {
    const f = fixture(t, {multiple: false, spec: {
        browserProbe: {urlField: 'url'}, identity: ['url', 'owner'], reuseVerified: true
    }});
    const request = {url: 'http://example.test/media', owner: 7};
    const browser = t.mock.method(globalThis, 'fetch', async () => ({type: 'opaque', status: 0}));
    f.form.value = {record: 1, requests: [request]};
    assert.deepEqual(await Promise.all([f.invoke('verify'), f.invoke('verify')]), [true, true]);
    assert.equal(await f.invoke('verify'), true);
    assert.equal(f.invoke('validate'), '');
    assert.equal(browser.mock.callCount(), 1);
    const [url, options] = browser.mock.calls[0].arguments;
    assert.equal(url, 'https://example.test/media');
    assert.equal(options.mode, 'no-cors');
    assert.equal(options.credentials, 'omit');
    assert.equal(f.fetches.length, 0);
    assert.equal(f.decisions.length, 0);

    f.form.value = {record: 1, requests: [{...request, owner: 8}]};
    assert.equal(f.invoke('validate'), 'required');
    assert.equal(await f.invoke('verify'), true);
    clearDeniedDataSourceState(f.readerId, new Error('denied'));
    assert.equal(f.invoke('validate'), 'required');
    assert.equal(browser.mock.callCount(), 2);
});

test('an opted-in reachability check distinguishes typed reader failures without exposing raw diagnostics', async t => {
    const f = fixture(t, {multiple: false, spec: {browserProbe: {urlField: 'url'}, retries: {}}});
    f.form.value = {record: 1, requests: [{url: 'https://example.test/media'}]};
    t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Network unavailable'); });
    const privateDetail = 'Reader error with private request diagnostics.';
    const errors = [
        [Object.assign(new Error(privateDetail), {status: 503}), 'This data is temporarily unavailable. Retry in a moment.'],
        [Object.assign(new Error(privateDetail), {status: 504}), 'The request timed out. Retry in a moment.'],
        [Object.assign(new Error('This source is not supported.'), {status: 422, code: 'business_validation'}), 'This source is not supported.'],
        [new Error(privateDetail), 'failed']
    ];
    for (const [index, [error, expected]] of errors.entries()) {
        const pending = f.invoke('verify');
        await f.waitForFetch(index);
        f.fetches[index].reject(error);
        assert.equal(await pending, false);
        assert.equal(f.invoke('validate'), expected);
        assert.equal(f.windowForm.peek().checkErrors, expected);
    }
    assert.equal(f.fetches.length, errors.length);
});

test('a timed out browser attempt falls back once and remains owned by its original draft', async t => {
    const f = fixture(t, {multiple: false, spec: {
        browserProbe: {urlField: 'url', timeoutMs: 10}, retries: {}, reuseVerified: true
    }});
    const request = {url: 'http://example.test/media'};
    f.form.value = {record: 1, requests: [request]};
    const browser = t.mock.method(globalThis, 'fetch', (_url, {signal}) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    }));
    const pending = f.invoke('verify');
    await f.waitForFetch(0);
    assert.deepEqual(f.fetches[0].parameters, {request});
    assert.equal(browser.mock.calls[0].arguments[1].signal.aborted, true);
    f.fetches[0].resolve({status: 'error', accept: false, errors: ['unreachable']});
    assert.equal(await pending, false);
    assert.equal(f.invoke('validate'), 'unreachable');

    const next = f.invoke('verify');
    f.form.value = {record: 2, requests: [request]};
    assert.equal(await next, false);
    assert.equal(browser.mock.calls[1].arguments[1].signal.aborted, true);
    assert.equal(f.fetches.length, 1, 'a replaced draft cannot trigger the fallback');
    assert.equal(f.invoke('validate'), 'required');
});
