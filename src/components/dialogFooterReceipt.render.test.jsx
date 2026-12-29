import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {signal} from '@preact/signals-react';
import MutationCommand from './primitives/MutationCommand.jsx';
import {it, expect, vi} from 'vitest';
import WindowContent from './WindowContent.jsx';
import {ForgeThemeBoundary, ForgeThemeProvider} from './ThemeBoundary.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {getDialogSignal, removeSignalsForKey} from '../core/store/signals.js';
import {executeCommand, getCommandState, retryCommandVerification} from './primitives/commandExecutor.js';
import '../packs/blueprint/index.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ||= class { observe() {} unobserve() {} disconnect() {} };
HTMLElement.prototype.scrollIntoView ||= function () {};
const turn = (fn) => act(async () => { fn?.(); await new Promise(resolve => setTimeout(resolve, 20)); });
async function until(check) {
    const end = Date.now() + 4000;
    while (!check() && Date.now() < end) await turn();
    expect(Boolean(check())).toBe(true);
}

for (const [outcome, writerInContent] of [['acknowledged', true], ['identity', true], ['rejected', true], ['unknown', true], ['acknowledged', false]]) {
    it('delivers the original ' + outcome + ' write without displaying its result in a replacement dialog (writer in content: ' + writerInContent + ')', async () => {
        const id = 'footer-receipt-' + outcome + '-' + writerInContent;
        const initial = {id: 'rows', dataSourceRef: 'rows', fetchData: false};
        const identityReceipt = outcome === 'identity';
        const command = {
            commandId: 'update', dataSourceRef: 'write',
            parameters: [{name: 'rowId', in: 'input', location: 'draft.parameters.rowId'}],
            ...(identityReceipt ? {receiptIdentity: {field: 'id', generated: true}, successFormState: {confirmed: true}} : {
                pendingState: {busy: true}, successState: {busy: false}, errorState: {busy: false}, indeterminateState: {busy: false},
            }),
            refresh: [{dataSourceRef: 'rows', bypassCache: true, clearSelection: true}],
        };
        const dialog = {
            id: 'form', title: 'Edit', dataSourceRef: 'draft', fetchOnOpen: false,
            content: {dataSourceRef: 'draft', fetchData: false, items: writerInContent ? [
                {id: 'receipt', type: 'label', dataSourceRef: 'write', scope: 'form', dataField: 'message'},
            ] : []},
            actions: [{id: 'cancel', label: 'Dismiss', close: true}, {id: 'save', label: 'Apply', mutationCommand: command}],
        };
        const dataSource = Object.fromEntries(['rows', 'draft', 'write'].map(ref => [ref, {
            service: {endpoint:'test', uri:'/'+ref, method:'POST'}, autoFetch: false, replayPendingFetchOnRestore: false, selectors: {data:'rows'},
        }]));
        const metadata = {windowKey:'editor', namespace:'Editor', dataSource, dialogs:[dialog], view:{content:initial}};
        const host = document.createElement('div');
        document.body.append(host);
        const root = createRoot(host);
        const invocations = [];
        let resolveWrite, rejectWrite;
        const deferred = new Promise((yes, no) => { resolveWrite = yes; rejectWrite = no; });
        const transport = async request => {
            invocations.push(request);
            return request.dataSourceRef === 'write' ? deferred : {rows: [{id:2}]};
        };
        const button = label => [...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === label);
        const feedback = () => document.querySelector('[role=dialog] .forge-mutation-command__status')?.textContent;
        try {
            await turn(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport:transport}}
                connectorConfig={{window:{service:{uri:'/editor'}}}}><WindowContent window={{windowId:id,windowKey:'editor'}}
                selectedMetadata={metadata}/></SettingProvider>));
            const owner = getWindowContext(id).Context('rows'), source = owner.Context('draft');
            const open = rowId => owner.handlers.window.openDialog({context:owner,parameters:{rowId},execution:{args:['form',{awaitResult:false}]}});
            await turn(() => open(1)); await until(() => button('Apply'));
            expect(invocations.filter(r => r.dataSourceRef === 'write')).toHaveLength(0);
            await turn(() => button('Apply').click()); await until(() => invocations.some(r => r.dataSourceRef === 'write'));
            await turn(() => button('Dismiss').click()); await until(() => !button('Apply'));
            await turn(() => open(2)); await until(() => button('Apply'));
            await turn(() => {owner.signals.selection.value={selected:{id:2},selection:[{id:2}],rowIndex:0};});
            expect(source.signals.input.peek().parameters.rowId).toBe(2);
            if (!identityReceipt) expect(source.signals.windowForm.peek().busy).toBe(true);
            expect(getCommandState(source,command).writerStatus).toBe('pending');
            expect(feedback()).not.toBe('Completed');

            const before = invocations.filter(r=>r.dataSourceRef==='rows').length;
            if (outcome === 'acknowledged') await turn(() => resolveWrite({rows:[]}));
            else if (outcome === 'identity') await turn(() => resolveWrite({rows:[{id:11}]}));
            else if (outcome === 'rejected') await turn(() => rejectWrite(Object.assign(new Error('Denied'),{status:403,code:'forbidden'})));
            else await turn(() => rejectWrite(Object.assign(new Error('Connection lost'),{code:'request_superseded'})));
            const expected = {acknowledged:'succeeded',identity:'succeeded',rejected:'failed',unknown:'indeterminate'}[outcome];
            await until(() => getCommandState(source,command).writerStatus === expected);
            expect(getCommandState(source,command).guarded).toBe(outcome === 'unknown');
            if (identityReceipt) {
                expect(source.signals.form.peek()?.confirmed).toBeUndefined();
                expect(button('Apply').disabled).toBe(false);
            } else expect(source.signals.windowForm.peek().busy).toBe(false);
            expect(source.signals.input.peek().parameters.rowId).toBe(2);
            expect(owner.signals.selection.peek().selected?.id).toBe(2);
            if (outcome === 'unknown') expect(feedback()).toMatch(/previous submission/i);
            else expect(feedback()).toBe('');
            expect(invocations.filter(r=>r.dataSourceRef==='rows')).toHaveLength(before + (outcome==='acknowledged'?1:0));
            expect(invocations.filter(r=>r.dataSourceRef==='write').map(r=>r.options.inputParameters)).toEqual([{rowId:1}]);
        } finally {
            resolveWrite({rows:[]}); await turn(() => root.unmount()); host.remove(); removeSignalsForKey(id);
        }
    });
}

it('retains a producer rejection across host rerenders, then scopes feedback to the writer and actor', async () => {
    const id = 'footer-context-replacement';
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const signals = {control: signal({}), input: signal({}), form: signal({}), windowForm: signal({})};
    const dialog = getDialogSignal(id + 'Dialogedit');
    const presentation = {recordId: 17};
    dialog.value = {open: true, props: presentation};
    const pending = [];
    const target = {signals: {control: signal({}), collection: signal([])}, handlers: {dataSource: {
        setInputParameters() {},
        fetchCollection() { return new Promise((resolve, reject) => pending.push({resolve, reject})); },
    }}};
    const first = {principal: {subject: 'first', roles: ['owner']}};
    const second = {principal: {subject: 'second', roles: ['reader']}};
    const command = {commandId: 'submit', dataSourceRef: 'writer', label: 'Apply'};
    const message = 'Column names must match.';
    const status = () => host.querySelector('[data-command-phase]').textContent;
    const button = () => host.querySelector('button');
    let context;
    function draw(authority, writer = 'writer') {
        // A host publishing a notification creates a new facade for the same mounted form.
        context = {signals, authorization: authority, identity: {windowId: id, dataSourceRef: 'draft', protectedWindow: true},
            Context: () => target};
        root.render(<MutationCommand command={{...command, dataSourceRef: writer}} context={context} dialogId="edit"/>);
    }
    async function submitAndReject() {
        const prior = pending.length;
        await turn(() => button().click());
        await until(() => pending.length === prior + 1);
        await turn(() => pending[prior].reject(Object.assign(new Error(message), {status: 422, code: 'business_validation'})));
        await until(() => status() === message);
    }
    try {
        await turn(() => draw(first));
        await submitAndReject();
        const node = host.querySelector('[data-command-phase]');
        await turn(() => draw(first));
        expect(host.querySelector('[data-command-phase]')).toBe(node);
        expect(dialog.peek().props).toBe(presentation);
        expect(status()).toBe(message);

        await turn(() => draw(first, 'anotherWriter'));
        expect(status()).toBe('');
        await submitAndReject();
        await turn(() => draw(second, 'anotherWriter'));
        expect(dialog.peek().props).toBe(presentation);
        expect(status()).toBe('');

        await turn(() => button().click());
        await until(() => pending.length === 3);
        await turn(() => draw(first, 'anotherWriter'));
        await turn(() => pending[2].reject(Object.assign(new Error('Old actor rejection.'), {status: 422, code: 'business_validation'})));
        expect(status()).not.toContain('Old actor rejection.');
        await turn(() => button().click());
        await until(() => pending.length === 4);
        await turn(() => pending[3].resolve({data: []}));
        await until(() => getCommandState(context, command).phase === 'succeeded');
    } finally {
        await turn(() => root.unmount()); host.remove(); removeSignalsForKey(id);
    }
});

const stagedReceipt = {confirmed: true, url: 'https://example.test/resource', proof: 'example-proof'};
const originalAttachment = {name: 'source.txt', filename: 'source.txt', data: 'AQ=='};

async function mountReceiptStage(scenario, recover, upload) {
    const windowId = 'receipt-stage-' + scenario;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const calls = [];
    let completeStage;
    const stageReply = new Promise(resolve => {completeStage = resolve;});
    const stage = {
        commandId: 'stage', dataSourceRef: 'stage', label: 'Stage',
        settledFormPatch: 'example.settle', settledFormPatchSource: 'receipt',
        settledFormPatchFields: ['attachment', 'url', 'proof'],
        receiptWhen: {source: 'collection', field: '0.confirmed', equals: true},
        rejectedWhen: {source: 'collection', field: '0.rejected', equals: true},
        reviewedScope: [{parameter: 'parent', source: 'windowForm', field: 'parent'}],
        ...(upload ? {prepare: 'example.prepareFiles'} :
            {parameters: [{name: 'attachment', in: 'form', location: 'draft.attachment'}]}),
        ...(recover && {invocationParameter: 'RequestId', recovery: {dataSourceRef: 'session', parameter: 'RequestId'}}),
    };
    const apply = {
        commandId: 'apply', dataSourceRef: 'apply',
        parameters: ['url', 'proof'].map(name => ({name, in: 'form', location: 'draft.' + name})),
        validateWhen: {source: 'form', field: 'proof', notEmpty: true},
        receiptWhen: {source: 'collection', field: '0.confirmed', equals: true},
    };
    const settle = vi.fn(({result}) => {
        const [{url, proof}] = result.writerRecords;
        return {url, proof};
    });
    const metadata = {
        windowKey: 'editor', namespace: 'example',
        authorizationSnapshot: {schemaVersion: 2, principal: {subject: 'operator', roles: [], features: []}},
        actions: {code: '({settle: args => context.services.example.settle(args), prepareFiles: ({extras}) => ({attachments: extras.files})})'},
        dataSource: Object.fromEntries(['owner', 'draft', 'stage', 'apply', ...(recover ? ['session'] : [])].map(ref => [ref, {
            service: {endpoint: 'test', uri: '/' + ref, method: ref === 'session' ? 'GET' : 'POST'}, autoFetch: ref === 'session',
            replayPendingFetchOnRestore: false, selectors: {data: 'rows'},
            ...(ref === 'owner' && {selectionMode: 'multi', uniqueKey: [{field: 'id'}]}),
        }])),
        view: {content: {id: 'owner', dataSourceRef: 'owner', fetchData: false, containers: [
            {id: 'stage-source', dataSourceRef: 'stage', fetchData: false},
        ]}},
        dialogs: [{id: 'form', title: 'Edit', dataSourceRef: 'draft', fetchOnOpen: false,
            content: {dataSourceRef: 'draft', fetchData: false, containers: upload ? [
                {id: 'attachments', dataSourceRef: 'draft', fetchData: false, uploadCollection: {
                    upload: stage, multiple: true, transport: 'mcpBlob', uploadOnSelect: upload.auto,
                }},
            ] : [
                {id: 'stage-button', mutationCommand: stage},
                {id: 'attachment-field', items: [{id: 'attachment', type: 'file'}]},
            ]},
            actions: [{id: 'save', label: 'Apply', mutationCommand: apply}, {id: 'dismiss', label: 'Dismiss', close: true}],
        }],
    };
    const transport = async ({dataSourceRef, options, admitWriter}) => {
        admitWriter?.();
        calls.push([dataSourceRef, options.inputParameters]);
        if (dataSourceRef === 'session') return recover(options);
        return dataSourceRef === 'stage' ? stageReply : {rows: [{confirmed: true}]};
    };
    transport.supportsReviewedDispatch = true;
    const editor = <SettingProvider connectorConfig={{window: {service: {uri: '/window'}}}}
        services={{dataConnectorTransport: transport, example: {settle}}}><WindowContent window={{windowId, windowKey: 'editor',
            ...(upload && {resourceTarget: {platform: 'web', formFactor: upload.size}})}}
        selectedMetadata={metadata}/></SettingProvider>;
    await turn(() => root.render(upload
        ? <ForgeThemeProvider themeId={upload.theme} componentSystem="shared" mode={upload.mode}>
            <ForgeThemeBoundary>{editor}</ForgeThemeBoundary>
        </ForgeThemeProvider> : editor));
    const owner = getWindowContext(windowId).Context('owner');
    const draft = owner.Context('draft');
    const setSelection = id => {owner.signals.selection.value = {selected: {id}, selection: [{id}], rowIndex: 0};};
    const open = (parent, attachment) => turn(() => {
        owner.signals.windowForm.value = {parent};
        setSelection(parent);
        owner.handlers.window.openDialog({context: owner, parameters: {parent}, execution: {args: ['form', {awaitResult: false}]}});
        draft.handlers.dataSource.setEditedFormData({values: {attachment}});
    });
    const button = label => [...document.querySelectorAll('[role=dialog] button')].find(node => node.textContent.trim() === label);
    const close = async () => {
        completeStage({rows: []});
        await turn(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    };
    return {calls, close, completeStage, open, owner, draft, button, stage, apply, settle, setSelection};
}

// Synthetic one-byte file. No filesystem or network input.
async function selectAttachment(read) {
    const picker = () => document.querySelector('[role=dialog] .forge-upload-collection input[type=file]');
    await until(picker);
    const file = {name: 'sample.txt', type: 'text/plain', size: 1, arrayBuffer: read};
    const input = picker();
    Object.defineProperty(input, 'files', {configurable: true, value: [file]});
    await turn(() => input.dispatchEvent(new Event('change', {bubbles: true})));
}

it.each([
    {auto: true, size: 'desktop', theme: 'design-system-2', mode: 'light'},
    {auto: true, size: 'phone', theme: 'test-contrast', mode: 'dark'},
    {auto: false, size: 'desktop', theme: 'test-contrast', mode: 'light'},
])('settles a reviewed upload once before explicit Apply ($size, $mode, auto=$auto)', async options => {
    const check = vi.fn(async () => ({rows: [{...stagedReceipt, rejected: false}]}));
    const v = await mountReceiptStage('upload-' + options.size + options.auto, check, options);
    try {
        await v.open(7, null);
        const read = vi.fn(async () => new Uint8Array([1]).buffer);
        await selectAttachment(read);
        if (!options.auto) {
            expect(v.calls).toEqual([]);
            await until(() => v.button('Stage') && !v.button('Stage').disabled);
            await turn(() => v.button('Stage').click());
        }
        await until(() => {
            const state = getCommandState(v.draft, v.stage);
            if (state.phase === 'failed') throw state.error || Error(state.message);
            return v.calls.length > 0;
        });
        expect(v.calls).toHaveLength(1);
        const [ref, input] = v.calls[0];
        expect(ref).toBe('stage');
        expect(input.attachments).toMatchObject([{filename: 'sample.txt', mimeType: 'text/plain', data: 'AQ=='}]);
        expect(input.RequestId).toBeTruthy();
        expect(v.button('Apply').disabled).toBe(true);
        await turn(() => v.completeStage({rows: [{confirmed: false, rejected: false}]}));
        await until(() => v.button('Check outcome') && !v.button('Check outcome').disabled);
        expect(v.settle).not.toHaveBeenCalled();
        await turn(() => v.button('Check outcome').click());
        await until(() => !v.button('Apply').disabled);
        expect(v.calls.slice(1)).toEqual([['session', {RequestId: input.RequestId}]]);
        expect(v.settle).toHaveBeenCalledOnce();
        expect(read).toHaveBeenCalledOnce();
        await turn(() => v.button('Apply').click());
        await until(() => v.calls.length === 3);
        expect(v.calls[2]).toEqual(['apply', {url: stagedReceipt.url, proof: stagedReceipt.proof}]);
    } finally {await v.close();}
});

it.each([false, true])('applies an upload receipt only to its original dialog (reopened: %s)', async reopened => {
    const v = await mountReceiptStage('upload-settlement-' + reopened, null,
        {auto: true, size: 'phone', theme: 'test-contrast', mode: 'light'});
    try {
        await v.open(7, null);
        await selectAttachment(async () => new Uint8Array([1]).buffer);
        await until(() => v.calls.length === 1);
        if (reopened) {
            await turn(() => v.button('Dismiss').click());
            await until(() => !v.button('Apply'));
            await v.open(8, null);
            await until(() => v.button('Apply'));
        }
        await turn(() => v.completeStage({rows: [{...stagedReceipt, rejected: false}]}));
        await until(() => !getCommandState(v.draft, v.stage).pending);
        expect(v.settle).toHaveBeenCalledTimes(reopened ? 0 : 1);
        expect(v.button('Apply').disabled).toBe(reopened);
        expect(v.calls.map(([ref]) => ref)).toEqual(['stage']);
    } finally {await v.close();}
});

it('does not upload if the reviewed parent changes while file bytes are being read', async () => {
    const v = await mountReceiptStage('upload-changed', null, {auto: true, size: 'desktop', theme: 'design-system-2', mode: 'dark'});
    try {
        await v.open(7, null);
        let finish;
        await selectAttachment(() => new Promise(resolve => {finish = resolve;}));
        await until(() => finish);
        await turn(() => {v.owner.signals.windowForm.value = {parent: 8};});
        await turn(() => finish(new Uint8Array([1]).buffer));
        await until(() => getCommandState(v.draft, v.stage).phase === 'failed');
        expect(getCommandState(v.draft, v.stage).error.code).toBe('reviewed_scope_changed');
        expect(v.calls).toEqual([]);
        expect(v.settle).not.toHaveBeenCalled();
        expect(v.button('Apply').disabled).toBe(true);
    } finally {await v.close();}
});

it('checks an unconfirmed submission by its exact captured parameter and settles only once after confirmation', async () => {
    const check = vi.fn().mockResolvedValueOnce({rows: [{confirmed: false, rejected: false}]})
        .mockResolvedValueOnce({rows: [{...stagedReceipt, rejected: false}]});
    const v = await mountReceiptStage('recover', check);
    try {
        await v.open(7, originalAttachment);
        await until(() => v.button('Stage'));
        await turn(() => v.button('Stage').click());
        await until(() => v.calls.length === 1);
        await turn(() => v.completeStage({rows: [{confirmed: false, rejected: false}]}));
        await until(() => v.button('Check outcome'));
        const unknown = getCommandState(v.draft, v.stage);
        expect(unknown).toMatchObject({phase: 'indeterminate', guarded: true, writerStatus: 'indeterminate'});
        const button = v.button('Check outcome');
        await turn(() => {button.click(); button.click();});
        await until(() => check.mock.calls.length === 1 && !v.button('Check outcome').disabled);
        expect(getCommandState(v.draft, v.stage)).toMatchObject({phase: 'indeterminate', guarded: true});
        expect(v.settle).not.toHaveBeenCalled();
        await turn(() => v.button('Check outcome').click());
        await until(() => getCommandState(v.draft, v.stage).phase === 'succeeded');
        expect(v.calls).toEqual([
            ['stage', {RequestId: unknown.invocationId, attachment: originalAttachment}],
            ['session', {RequestId: unknown.invocationId}], ['session', {RequestId: unknown.invocationId}],
        ]);
        expect(check.mock.calls.map(([options]) => options.cache)).toEqual([{bypassCache: true}, {bypassCache: true}]);
        expect(v.settle).toHaveBeenCalledTimes(1);
        expect(v.settle.mock.calls[0][0].result.invocationId).toBe(unknown.invocationId);
        expect(v.draft.signals.form.peek()).toMatchObject({url: stagedReceipt.url, proof: stagedReceipt.proof});
    } finally {await v.close();}
});

it.each(['replacement dialog', 'replacement file'])('keeps the original guard when a recovery read outlives its %s', async replacement => {
    let confirm;
    const check = vi.fn().mockImplementation(() => new Promise(resolve => {confirm = resolve;}));
    const v = await mountReceiptStage('recover-' + replacement.replace(' ', '-'), check);
    try {
        await v.open(7, originalAttachment);
        await until(() => v.button('Stage'));
        await turn(() => v.button('Stage').click());
        await until(() => v.calls.length === 1);
        await turn(() => v.completeStage({rows: [{confirmed: false, rejected: false}]}));
        await until(() => v.button('Check outcome'));
        await turn(() => v.button('Check outcome').click());
        await until(() => check.mock.calls.length === 1);
        const file = {name: 'replacement.txt'};
        if (replacement === 'replacement dialog') {
            await turn(() => v.button('Dismiss').click());
            await v.open(8, file);
        } else await turn(() => v.draft.handlers.dataSource.setEditedFormData({values: {attachment: file}}));
        await turn(() => confirm({rows: [{...stagedReceipt, rejected: false}]}));
        await until(() => !getCommandState(v.draft, v.stage).pending);
        expect(v.settle).not.toHaveBeenCalled();
        expect(v.button('Check outcome')).toBeUndefined();
        expect(v.draft.signals.form.peek().attachment).toEqual(file);
        expect(getCommandState(v.draft, v.stage)).toMatchObject({phase: 'indeterminate', guarded: true, pending: false});
        expect(v.calls.map(([source]) => source)).toEqual(['stage', 'session']);
    } finally {await v.close();}
});

it('uses the Stage receipt to patch the originating draft before a separate Apply writer', async () => {
    const fixture = await mountReceiptStage('apply');
    const {calls, completeStage, open, draft, button, settle, apply} = fixture;
    try {
        await open(7, originalAttachment);
        await until(() => button('Stage'));
        expect(button('Apply').disabled).toBe(true);
        await turn(() => button('Stage').click());
        await until(() => calls.length === 1);
        expect(settle).not.toHaveBeenCalled();
        await turn(() => completeStage({rows: [{...stagedReceipt, rejected: false}]}));
        await until(() => !button('Apply').disabled);
        expect(settle).toHaveBeenCalledTimes(1);
        const {result} = settle.mock.calls[0][0];
        expect(result).toMatchObject({commandId: 'stage', invocationId: expect.any(String), status: 'succeeded',
            writerRecords: [{...stagedReceipt, rejected: false}]});
        expect(Object.isFrozen(result.writerRecords)).toBe(true);
        expect(Object.isFrozen(result.writerRecords[0])).toBe(true);
        await turn(() => button('Apply').click());
        await until(() => getCommandState(draft, apply).phase === 'succeeded');
        expect(calls).toEqual([
            ['stage', {attachment: originalAttachment}], ['apply', {url: stagedReceipt.url, proof: stagedReceipt.proof}],
        ]);
        expect(draft.signals.form.peek()).toMatchObject({attachment: originalAttachment, url: stagedReceipt.url, proof: stagedReceipt.proof});
    } finally {await fixture.close();}
});

for (const [scenario, settleReceipt, expectedMessage] of [
    ['missing-proof', ({result}) => {
        if (!result.writerRecords[0].proof) throw new Error('Receipt proof is missing.\nInternal details.');
    }, 'Receipt proof is missing.'],
    ['internal-exception', () => {throw new TypeError('Internal details.');}, 'Saved. Some related data could not be refreshed.'],
    ['invalid-patch', () => [], 'Saved. Some related data could not be refreshed.'],
]) {
    it('shows the receipt settlement status in the originating dialog for ' + scenario, async () => {
        const fixture = await mountReceiptStage(scenario);
        const {calls, completeStage, open, draft, button, settle, stage} = fixture;
        try {
            settle.mockImplementationOnce(settleReceipt);
            await open(7, originalAttachment);
            await until(() => button('Stage'));
            const submitted = draft.signals.form.peek();
            await turn(() => button('Stage').click());
            await until(() => calls.length === 1);
            await turn(() => completeStage({rows: [{confirmed: true, rejected: false, url: stagedReceipt.url}]}));
            await until(() => getCommandState(draft, stage).syncStatus === 'partial_failure');
            expect(getCommandState(draft, stage)).toMatchObject({
                phase: 'succeeded', writerStatus: 'succeeded', warnings: [{stage: 'settledFormPatch'}],
            });
            expect([...document.querySelectorAll('[role=dialog] .forge-mutation-command__status')]
                .find(status => status.dataset.commandPhase === 'succeeded')?.textContent).toBe(expectedMessage);
            expect(button('Apply').disabled).toBe(true);
            expect(draft.signals.form.peek()).toEqual(submitted);
            expect(settle).toHaveBeenCalledTimes(1);
            expect(calls).toEqual([['stage', {attachment: originalAttachment}]]);
        } finally {await fixture.close();}
    });
}

for (const scenario of ['rejected', 'unknown', 'file-decode', 'replacement-dialog', 'closed', 'parent', 'parent-restored', 'selection', 'actor']) {
    it('preserves the current draft when receipt settlement is ' + scenario, async () => {
        const fixture = await mountReceiptStage(scenario);
        const {calls, completeStage, open, owner, draft, button, settle, stage, setSelection} = fixture;
        const replacement = {name: 'replacement.txt', filename: 'replacement.txt', data: 'Ag=='};
        let finishRead;
        try {
            await open(7, originalAttachment);
            await until(() => button('Stage'));
            await turn(() => button('Stage').click());
            await until(() => calls.length === 1);
            if (scenario === 'file-decode') {
                const input = document.querySelector('[role=dialog] input[type=file]');
                const reading = new Promise(resolve => {finishRead = resolve;});
                Object.defineProperty(input, 'files', {configurable: true, value: [{...replacement, size: 1, arrayBuffer: () => reading}]});
                await turn(() => input.dispatchEvent(new Event('change', {bubbles: true})));
                expect(draft.signals.form.peek().attachment).toEqual(originalAttachment);
            }
            if (scenario === 'replacement-dialog' || scenario === 'closed') {
                await turn(() => button('Dismiss').click());
                await until(() => !button('Stage'));
                if (scenario === 'replacement-dialog') await open(9, replacement);
            }
            if (scenario === 'parent' || scenario === 'parent-restored') await turn(() => {owner.signals.windowForm.value = {parent: 9};});
            if (scenario === 'parent-restored') await turn(() => {owner.signals.windowForm.value = {parent: 7};});
            if (scenario === 'selection') await turn(() => setSelection(9));
            if (scenario === 'actor') await turn(() => {
                owner.authorization = {...owner.authorization, principal: {subject: 'replacement'}};
            });
            const row = scenario === 'rejected' ? {rejected: true, message: 'Invalid source'} : scenario === 'unknown'
                ? {rejected: false} : {...stagedReceipt, rejected: false};
            await turn(() => completeStage({rows: [row]}));
            const outcome = {rejected: 'failed', unknown: 'indeterminate'}[scenario] || 'succeeded';
            await until(() => !['pending', 'not_invoked'].includes(getCommandState(draft, stage).writerStatus));
            const state = getCommandState(draft, stage);
            expect(state.writerStatus, state.error?.message || state.message).toBe(outcome);
            expect(settle).not.toHaveBeenCalled();
            expect(draft.signals.form.peek()).not.toHaveProperty('url');
            expect(draft.signals.form.peek()).not.toHaveProperty('proof');
            if (scenario !== 'closed') expect(button('Apply').disabled).toBe(true);
            if (scenario === 'file-decode') {
                await turn(() => finishRead(Uint8Array.of(2).buffer));
                await until(() => draft.signals.form.peek().attachment?.data === replacement.data);
            }
            expect(draft.signals.form.peek().attachment).toMatchObject(['file-decode', 'replacement-dialog'].includes(scenario)
                ? replacement : originalAttachment);
            expect(calls).toEqual([['stage', {attachment: originalAttachment}]]);
        } finally {finishRead?.(new ArrayBuffer(1)); await fixture.close();}
    });
}

let readbackFixture = 0;
async function mountReadback({generated = false, resultPath = '0.data', settle, missingSettlementHandler = false,
    keepOpen = false, writeReply, envelopeField} = {}) {
    const id = 'verified-footer-' + ++readbackFixture;
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    const invocations = [];
    const submitted = generated ? [{label: null}] : [{key: 7, label: null}, {key: 8}];
    const acknowledged = generated ? [19] : [7, 8];
    const stored = () => acknowledged.map(key => ({key, account: 41, workspace: 5, title: 'Old'}));
    let reply = () => ({rows: stored()});
    const command = {
        commandId: 'verify', dataSourceRef: 'write',
        ...((settle || missingSettlementHandler) && {settledFormPatch: 'example.settle'}),
        parameters: [{name: 'items', in: 'form', location: 'draft.items'}],
        receiptIdentity: generated ? {field: 'key', generated: true} : {field: 'key', submittedRows: 'items'},
        receiptWhen: {source: 'collection', field: '0.marker', equals: 'accepted'},
        resultState: {receiptMessage: ['0.messages.0']},
        reconcile: {mode: 'refetch', resultPath, dataSourceRef: 'read', verify: {
            idsParameter: 'keys', ...(generated && {submittedRows: 'items'}),
            scope: [
                {field: 'account', parameter: {name: 'account', in: 'input', location: 'draft.parameters.account'}, passToReader: true},
                {field: 'workspace', parameter: {name: 'workspace', from: 'draft:windowform', to: 'read:input', location: 'workspace'}},
            ],
            fields: {label: 'title'},
        }},
    };
    if (envelopeField) {
        command.receiptIdentity.envelopeField = envelopeField;
        delete command.reconcile.resultPath;
    }
    const dialogs = [{id: 'form', title: 'Edit', dataSourceRef: 'draft', fetchOnOpen: false,
        content: {dataSourceRef: 'draft', fetchData: false},
        actions: [{id: 'save', label: 'Apply', close: !keepOpen, mutationCommand: command}, {id: 'cancel', label: 'Dismiss', close: true}]}];
    const metadata = {
        ...(settle && {namespace: 'example', actions: {code: '({settle: args => context.services.example.settle(args)})'}}),
        dataSource: Object.fromEntries(['owner', 'draft', 'write', 'read'].map(ref => [ref, {
            service: {endpoint:'test', uri:'/'+ref, method:ref === 'write' ? 'POST' : 'GET'}, autoFetch: false, selectors: {data:'rows'},
            ...(ref === 'owner' && {selectionMode: 'multi', uniqueKey: [{field: 'key'}]}),
        }])),
        dialogs,
        view: {content: {id: 'owner', dataSourceRef: 'owner', fetchData: false, containers: [
            {id: 'readPanel', dataSourceRef: 'read', fetchData: false},
        ]}},
    };
    const transport = async request => {
        invocations.push(request);
        if (request.dataSourceRef === 'write') return writeReply ? writeReply() :
            {rows: [{data: acknowledged.map(key => ({key})), marker: 'accepted', messages: ['Acknowledged']}]};
        if (request.dataSourceRef === 'read') return reply();
        return {rows: []};
    };
    await turn(() => root.render(<SettingProvider endpoints={{}} services={{dataConnectorTransport:transport, example: {settle}}}
        connectorConfig={{window:{service:{uri:'/editor'}}}}><WindowContent window={{windowId:id,windowKey:'editor'}}
        selectedMetadata={metadata}/></SettingProvider>));
    const owner = getWindowContext(id).Context('owner'), draft = owner.Context('draft');
    const dialog = getDialogSignal(id + 'Dialogform');
    const open = (account = 41) => turn(() => owner.handlers.window.openDialog({
        context: owner, parameters: {account: [account]}, execution: {args: ['form', {awaitResult: false}]},
    }));
    const selectOnOwner = rows => turn(() => {
        owner.signals.selection.value = {selection: rows, selected: rows[0], rowIndex: 0};
    });
    await selectOnOwner([{key: 7, title: 'Owner display 7'}, {key: 8, title: 'Owner display 8'}]);
    await open();
    const buttons = label => [...document.querySelectorAll('[role=dialog] button')].find(button => button.textContent.trim() === label);
    await until(() => buttons('Apply'));
    const seed = () => turn(() => {
        draft.handlers.dataSource.setEditedFormData({values: {items: submitted}});
        draft.signals.windowForm.value = {workspace: 5};
    });
    await seed();
    return {
        acknowledged, buttons, command, dialog, draft, invocations, open, seed, selectOnOwner, stored,
        setReply: next => {reply = next;},
        close: async () => {await turn(() => root.unmount()); host.remove(); removeSignalsForKey(id);},
    };
}

it('patches only the submitting draft with detached settlement evidence, including a read-only retry', async () => {
    const outcomes = [];
    const v = await mountReadback({keepOpen: true, settle: ({context, result, form}) => {
        expect(context.identity.dataSourceRef).toBe('draft');
        outcomes.push(result);
        form.items[0].key = 90;
        result.writerRecords[0].messages.push('Local marker');
        return {settled: result.status, verifiedTitles: result.readbackRows.map(row => row.title)};
    }});
    try {
        await turn(() => v.buttons('Apply').click());
        await until(() => v.buttons('Retry verification'));
        expect(v.draft.signals.form.peek()).toMatchObject({settled: 'verification_failed', items: [{key: 7}, {key: 8}]});
        expect(outcomes[0]).toMatchObject({status: 'verification_failed', readbackRows: [], warnings: [], error: {message: expect.any(String)}});
        await turn(() => v.draft.handlers.dataSource.setEditedFormData({values: {...v.draft.signals.form.peek(), concurrentField: 'keep'}}));
        v.setReply(() => ({rows: [{...v.stored()[0], title: null}, v.stored()[1]]}));
        await turn(() => {const retry = v.buttons('Retry verification'); retry.click(); retry.click();});
        await until(() => v.draft.signals.form.peek().settled === 'succeeded');
        expect(v.draft.signals.form.peek()).toMatchObject({verifiedTitles: [null, 'Old'], concurrentField: 'keep'});
        expect(outcomes.map(result => [result.status, result.writerRecords[0].messages])).toEqual([
            ['verification_failed', ['Acknowledged', 'Local marker']], ['succeeded', ['Acknowledged', 'Local marker']],
        ]);
        expect(outcomes[1].error).toBeNull();
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read', 'read']);
    } finally {await v.close();}
});

it('preserves reader error and acknowledgement when the settlement handler returns an unsafe patch', async () => {
    const v = await mountReadback({keepOpen: true, settle: () => JSON.parse('{"receipt":{"__proto__":{}}}')});
    const error = Object.assign(new Error('Reader unavailable'), {code: 'reader_unavailable', status: 503});
    try {
        v.setReply(() => {throw error;});
        await turn(() => v.buttons('Apply').click());
        await until(() => v.buttons('Retry verification'));
        expect(getCommandState(v.draft, v.command)).toMatchObject({
            phase: 'verification_failed', writerStatus: 'succeeded', error: {code: 'reader_unavailable'},
            warnings: [{stage: 'settledFormPatch'}],
        });
        expect(v.draft.signals.form.peek()).not.toHaveProperty('receipt');
    } finally {await v.close();}
});

it('reports an unavailable settlement handler after a verified acknowledgement', async () => {
    const v = await mountReadback({keepOpen: true, missingSettlementHandler: true});
    try {
        v.setReply(() => ({rows: [{...v.stored()[0], title: null}, v.stored()[1]]}));
        await turn(() => v.buttons('Apply').click());
        await until(() => getCommandState(v.draft, v.command).phase === 'succeeded');
        expect(getCommandState(v.draft, v.command)).toMatchObject({
            writerStatus: 'succeeded', syncStatus: 'partial_failure', warnings: [{stage: 'settledFormPatch'}],
        });
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read']);
    } finally {await v.close();}
});

it('skips the settlement hook on an unacknowledged writer outcome', async () => {
    let calls = 0;
    const v = await mountReadback({settle: () => {calls++; return {settled: true};}, writeReply: () => ({rows: []})});
    try {
        await turn(() => v.buttons('Apply').click());
        await until(() => getCommandState(v.draft, v.command).phase === 'indeterminate');
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write']);
        expect(calls).toBe(0);
    } finally {await v.close();}
});

it('verifies nested writer identities and retries only the read from the same footer', async () => {
    const v = await mountReadback();
    try {
        await turn(() => v.buttons('Apply').click());
        await until(() => v.buttons('Retry verification'));
        expect(v.dialog.peek().open).toBe(true);
        expect(v.draft.signals.windowForm.peek().receiptMessage).toBeUndefined();
        expect(getCommandState(v.draft, v.command)).toMatchObject({phase: 'verification_failed', writerStatus: 'succeeded', syncStatus: 'verification_failed'});
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read']);
        expect(v.invocations[1].options).toMatchObject({inputParameters: {keys: [7, 8], account: [41]}, cache: {bypassCache: true}});
        expect(v.invocations[1].options.inputParameters).not.toHaveProperty('workspace');
        // The explicit null must be echoed by the reader; the omitted title of
        // the second row is deliberately left at its stored value.
        v.setReply(() => ({rows: [{...v.stored()[0], title: null}, v.stored()[1]]}));
        const retry = v.buttons('Retry verification');
        await turn(() => {retry.click(); retry.click();});
        await until(() => !v.dialog.peek().open);
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read', 'read']);
        expect(v.draft.signals.windowForm.peek().receiptMessage).toBe('Acknowledged');
    } finally {await v.close();}
});

it('does not retry or close a replacement scope after a verification failure', async () => {
    const v = await mountReadback();
    try {
        await turn(() => v.buttons('Apply').click());
        await until(() => v.buttons('Retry verification'));
        const staleRetry = v.buttons('Retry verification');
        await turn(() => {v.draft.signals.windowForm.value = {workspace: 6};});
        await turn(() => {v.draft.signals.windowForm.value = {workspace: 5};});
        expect(v.buttons('Retry verification')).toBeUndefined();
        expect(v.buttons('Apply').disabled).toBe(true);
        await turn(() => {staleRetry.click(); v.buttons('Apply').click();});
        expect(v.dialog.peek().open).toBe(true);
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read']);
        expect(getCommandState(v.draft, v.command)).toMatchObject({phase: 'verification_abandoned', writerStatus: 'succeeded', syncStatus: 'verification_superseded'});
        expect(v.draft.signals.windowForm.peek().receiptMessage).toBeUndefined();
        await turn(() => v.buttons('Dismiss').click());
        await until(() => !v.dialog.peek().open);
        await v.open();
        await until(() => v.buttons('Apply') && !v.buttons('Apply').disabled);
        await v.seed();
        await turn(() => v.buttons('Apply').click());
        await until(() => v.buttons('Retry verification'));
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read', 'write', 'read']);
    } finally {await v.close();}
});

it('verifies the generated identity with the submitted row', async () => {
    const v = await mountReadback({generated: true});
    try {
        v.setReply(() => ({rows: [{...v.stored()[0], title: null}]}));
        await turn(() => v.buttons('Apply').click());
        await until(() => !v.dialog.peek().open);
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read']);
        expect(v.invocations[1].options.inputParameters.keys).toEqual([19]);
    } finally {await v.close();}
});

it('admits flat identities or one complete envelope and preserves the original writer rows', async () => {
    const flat = [{key: 7, marker: 'accepted'}, {key: 8}];
    const wrapped = {marker: 'accepted', records: flat, messages: ['retained warning']};
    for (const [rows, valid] of [[flat, true], [[wrapped], true], [[wrapped, wrapped], false],
        [[wrapped, flat[0]], false], [[{...wrapped, key: 7}], false],
        [[{...wrapped, records: [{key: 7, records: []}, {key: 8}]}], false],
        [[{...wrapped, records: [flat[0], flat[0]]}], false]]) {
        const evidence = [];
        const v = await mountReadback({envelopeField: 'records', keepOpen: true,
            settle: ({result}) => {evidence.push(result); return null;}, writeReply: () => ({rows})});
        try {
            v.setReply(() => ({rows: v.stored().map(row => ({...row, title: null}))}));
            await turn(() => v.buttons('Apply').click());
            await until(() => getCommandState(v.draft, v.command).phase === (valid ? 'succeeded' : 'indeterminate'));
            expect(v.invocations.map(call => call.dataSourceRef)).toEqual(valid ? ['write', 'read'] : ['write']);
            if (valid) expect(evidence[0].writerRecords).toEqual(rows);
            else expect(evidence).toEqual([]);
        } finally {await v.close();}
    }
});

it('does not substitute outer records for a missing explicit receipt path', async () => {
    const v = await mountReadback({resultPath: '0.missing'});
    try {
        await turn(() => v.buttons('Apply').click());
        await until(() => getCommandState(v.draft, v.command).phase === 'indeterminate');
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write']);
        expect(v.dialog.peek().open).toBe(true);
        expect(v.buttons('Retry verification')).toBeUndefined();
    } finally {await v.close();}
});

it('fences an in-flight read-only retry when selection changes', async () => {
    const outcomes = [];
    const v = await mountReadback({settle: ({result}) => {outcomes.push(result.status); return {settled: result.status};}});
    let finish;
    try {
        await turn(() => v.buttons('Apply').click());
        await until(() => v.buttons('Retry verification'));
        v.setReply(() => new Promise(resolve => {finish = resolve;}));
        await turn(() => v.buttons('Retry verification').click());
        await until(() => finish);
        await turn(() => {v.draft.signals.selection.value = {selected: {key: 9}, selection: [{key: 9}], rowIndex: 0};});
        await turn(() => finish({rows: [{...v.stored()[0], title: null}, v.stored()[1]]}));
        expect(v.dialog.peek().open).toBe(true);
        expect(v.buttons('Retry verification')).toBeUndefined();
        expect(v.draft.signals.windowForm.peek().receiptMessage).toBeUndefined();
        expect(getCommandState(v.draft, v.command)).toMatchObject({writerStatus: 'succeeded', syncStatus: 'verification_superseded'});
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read', 'read']);
        expect(outcomes).toEqual(['verification_failed']);
        expect(v.draft.signals.form.peek().settled).toBe('verification_failed');
    } finally {await v.close();}
});

it('cannot reuse an acknowledged submission after the actor changes away and back', async () => {
    const v = await mountReadback();
    const surface = document.createElement('div'); document.body.append(surface);
    const footer = createRoot(surface);
    const original = {principal: {subject: 'initiator'}};
    const draw = authority => turn(() => footer.render(<MutationCommand
        command={v.command} context={{...v.draft, authorization: authority}} dialogId="form">Apply</MutationCommand>));
    const button = () => surface.querySelector('button');
    try {
        await draw(original);
        await turn(() => button().click());
        await until(() => button()?.textContent === 'Retry verification');
        const obsoleteRetry = button();
        await draw({principal: {subject: 'replacement'}});
        await draw(original);
        expect(button().textContent).toBe('Apply');
        expect(button().disabled).toBe(true);
        await turn(() => {obsoleteRetry.click(); button().click();});
        expect(v.dialog.peek().open).toBe(true);
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read']);
        expect(v.draft.signals.windowForm.peek().receiptMessage).toBeUndefined();
    } finally {await turn(() => footer.unmount()); surface.remove(); await v.close();}
});

it('returns the original writer records and preserves reader errors without persisting evidence in command state', async () => {
    const v = await mountReadback({generated: true});
    const error = Object.assign(new Error('Fixture reader unavailable'), {code: 'reader_unavailable', status: 503});
    const expected = [{data: [{key: 19}], marker: 'accepted', messages: ['Acknowledged']}];
    const outcomes = [];
    try {
        v.setReply(() => {throw error;});
        let completion;
        await turn(() => {completion = executeCommand(v.draft, v.command, {}, {dialogId: 'form', onSettled: outcome => outcomes.push(outcome)});});
        const failed = await completion;
        expect(failed).toMatchObject({status: 'verification_failed', writerStatus: 'succeeded', error: {code: 'reader_unavailable'}, writerRecords: expected});
        expect(failed).not.toHaveProperty('readbackRows');
        expect(getCommandState(v.draft, v.command)).not.toHaveProperty('writerRecords');
        const row = {...v.stored()[0], title: null};
        v.setReply(() => ({rows: [row]}));
        await turn(() => {completion = retryCommandVerification(v.draft, v.command);});
        expect(await completion).toMatchObject({status: 'succeeded', writerRecords: expected, readbackRows: [row]});
        expect(outcomes.map(({status}) => status)).toEqual(['verification_failed', 'succeeded']);
        expect(getCommandState(v.draft, v.command)).not.toHaveProperty('readbackRows');
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read', 'read']);
    } finally {await v.close();}
});


it('fences distinct caller selection without discarding a harmless row-label refresh', async () => {
    const v = await mountReadback();
    try {
        await turn(() => v.buttons('Apply').click());
        await until(() => v.buttons('Retry verification'));
        await v.selectOnOwner([{key: 7, title: 'Updated label'}, {key: 8, title: 'Different label'}]);
        expect(v.buttons('Retry verification').disabled).toBe(false);
        const obsoleteRetry = v.buttons('Retry verification');
        await v.selectOnOwner([{key: 8, title: 'Different label'}]);
        await v.selectOnOwner([{key: 7, title: 'Updated label'}, {key: 8, title: 'Different label'}]);
        expect(v.buttons('Retry verification')).toBeUndefined();
        expect(v.buttons('Apply').disabled).toBe(true);
        expect(v.dialog.peek().open).toBe(true);
        await turn(() => {obsoleteRetry.click(); v.buttons('Apply').click();});
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read']);
        expect(v.draft.signals.windowForm.peek().receiptMessage).toBeUndefined();

        await turn(() => v.buttons('Dismiss').click());
        await until(() => !v.dialog.peek().open);
        await v.open();
        await v.seed();
        await until(() => v.buttons('Apply') && !v.buttons('Apply').disabled);
        await turn(() => v.buttons('Apply').click());
        await until(() => v.buttons('Retry verification'));
        expect(v.invocations.map(r => r.dataSourceRef)).toEqual(['write', 'read', 'write', 'read']);
    } finally {await v.close();}
});

it.each([422, 409, 503])('keeps the original dialog lease through guarded failure handling for HTTP %i', async status => {
    const {default: command} = await import('../../testdata/table-source-binding/failure-handler.json');
    const windowId = 'reviewed-failure-' + status;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const metadata = {
        windowKey:'library', namespace:'Library',
        authorizationSnapshot:{principal:{subject:'member'}},
        actions:{code:`({failed: ({result}) => ({
            state:{http:result.httpStatus, outcome:result.status},
            refresh:result.httpStatus !== 422,
            close:result.httpStatus === 409
        })})`},
        dataSource:Object.fromEntries(['books','draft','save'].map(id => [id, {
            id,service:{uri:'/' + id, method:id === 'save' ? 'POST' : 'GET'},autoFetch:false,
            selectionMode:'none',selectors:{data:'rows'}
        }])),
        view:{content:{id:'books',dataSourceRef:'books',fetchData:false,containers:[
            {id:'save-source',dataSourceRef:'save',fetchData:false},
        ]}},
        dialogs:[{id:'edit',title:'Edit book',dataSourceRef:'draft',fetchOnOpen:false,
            content:{id:'fields',dataSourceRef:'draft',fetchData:false,items:[{id:'title',type:'text',dataField:'title'}]},
            actions:[{id:'save',label:'Save book',mutationCommand:command}]}],
    };
    let reject, finishRead;
    const calls = [];
    const transport = Object.assign(({dataSourceRef,admitWriter}) => {
        admitWriter?.();
        calls.push(dataSourceRef);
        return new Promise((resolve, fail) => {
            if (dataSourceRef === 'save') reject = fail;
            else finishRead = () => resolve({rows:[]});
        });
    }, {supportsReviewedDispatch:true});
    const button = () => [...document.querySelectorAll('[role=dialog] button')].find(node => node.textContent.trim() === 'Save book');
    try {
        await turn(() => root.render(<SettingProvider connectorConfig={{window:{service:{uri:'/window'}}}}
            services={{dataConnectorTransport:transport}}>
            <WindowContent window={{windowId,windowKey:'library'}} selectedMetadata={metadata}/>
        </SettingProvider>));
        const owner = getWindowContext(windowId).Context('books');
        const dialog = getDialogSignal(windowId + 'Dialogedit');
        await turn(() => {
            owner.signals.windowForm.value = {OwnerId:7};
            owner.handlers.window.openDialog({context:owner, parameters:{OwnerId:7}, execution:{args:['edit']}});
        });
        await until(() => button() && !button().disabled);
        await turn(() => {button().click();button().click();});
        await until(() => reject);
        expect(calls).toEqual(['save']);
        await turn(() => reject(Object.assign(new Error('Rejected'),{status})));
        await until(() => owner.signals.windowForm.peek().http === status);
        expect(owner.signals.windowForm.peek().outcome).toBe(status === 503 ? 'indeterminate' : 'failed');
        if (status !== 422) {
            await until(() => finishRead);
            expect(dialog.peek().open).toBe(true);
            expect(button().disabled).toBe(true);
            await turn(finishRead);
        }
        await until(() => dialog.peek().open === (status !== 409));
        expect(calls).toEqual(status === 422 ? ['save'] : ['save','books']);
        if (status !== 409) expect(button().disabled).toBe(status === 503);
    } finally {
        await turn(() => root.unmount());
        host.remove();
        removeSignalsForKey(windowId);
    }
});
