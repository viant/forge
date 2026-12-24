import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {expect, it, vi} from 'vitest';
import {signal} from '@preact/signals-react';
import {TargetingChoicePostal} from './TargetingChoiceList.jsx';
import WindowContent from './WindowContent.jsx';
import {SettingProvider} from '../core/context/Setting.jsx';
import {getWindowContext} from '../core/context/registry.js';
import {findDialogSignal, removeSignalsForKey} from '../core/store/signals.js';
import '../packs/blueprint/index.jsx';
import {ForgeThemeProvider} from './ThemeBoundary.jsx';
import {getMutationCommandState} from './primitives/primitiveMutation.js';

const recordDrawerSize = vi.hoisted(() => vi.fn());
vi.mock('./table/ListPageDrawer.jsx', async importOriginal => {
    const original = await importOriginal();
    const Drawer = original.default;
    return {...original, default: function ObservedDrawer(props) {
        recordDrawerSize(props.size);
        return <Drawer {...props}/>;
    }};
});

// Independently authored generic record. Every request stays in memory.
let formSerial = 0;
async function formDrawerFixture({theme = 'design-system-2', mode = 'light', confirmDiscard,
    explicitFooter = false, footerDraft = false, writable = true, canClose = () => true, ownRefresh = false,
    keyed = true, prepare} = {}) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = `standalone-form-${++formSerial}`;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host), writes = [], validation = vi.fn(form => form.name ? '' : 'A name is required.'), reset = vi.fn();
    let completeWrite, failWrite, freshRecord = {id: 7, name: 'Changed', writable}, beforeRead;
    const spec = {
        dataSourceRef: 'record', wrapContent: true, validate: 'Example.validate', onReset: 'Example.reset', confirmDiscard,
        submitWhen: {source: 'form', field: 'writable', equals: true},
        submit: {commandId: 'save-record', dataSourceRef: 'writer',
            ...(ownRefresh ? {refresh: [{dataSourceRef: 'record', bypassCache: true}]} : {}),
            ...(prepare ? {prepare: 'Example.prepare'} : {})},
    };
    const metadata = {
        namespace: 'Example',
        actions: {code: '({validate: ({form}) => context.services.example.validate(form), reset: args => context.services.example.reset(args), closing: () => context.services.example.closing(), prepare: args => context.services.example.prepare(args)})'},
        dataSource: {
            record: ownRefresh ? {id: 'record', autoFetch: false, selectionMode: 'single', selectors: {data: 'data'},
                service: {uri: '/fixture/record'}, ...(keyed ? {uniqueKey: [{field: 'id'}]} : {})}
                : {id: 'record', autoFetch: false, backend: {kind: 'inline', rows: []}},
            writer: {id: 'writer', autoFetch: false, service: {uri: '/fixture/writer'}},
        },
        view: {content: {id: 'home', dataSourceRef: 'record', fetchData: false}},
        dialogs: [{
            id: 'settings', title: 'Record Settings', dataSourceRef: 'record', fetchOnOpen: false,
            properties: {presentation: 'action-drawer', drawerSize: 'medium', searchable: false,
                bodyClassName: 'forge-details-drawer-body', contentClassName: 'forge-details-editor-sections'},
            on: [{event: 'onClose', handler: 'Example.closing'}],
            content: {id: 'record-properties', dataSourceRef: 'record', fetchData: false,
                ...(footerDraft ? {containers: [{id: 'record-mutation', className: 'forge-drawer-footer-form',
                    dataSourceRef: 'record', draftForm: spec}]}
                    : {draftForm: spec}),
                layout: {kind: 'grid', columns: 1, labels: {mode: 'top'}},
                items: [{id: 'name', label: 'Name', type: 'text', scope: 'form', dataField: 'name', properties: {required: true}}]},
            ...(explicitFooter ? {actions: [{id: 'custom-close', label: 'Custom close', close: true}]} : {}),
        }],
    };
    const settle = async action => act(async () => {
        action?.();
        for (let i = 0; i < 50; i++) await Promise.resolve();
    });
    await settle(() => root.render(<SettingProvider endpoints={{}}
        services={{example: {validate: validation, reset, closing: canClose, prepare}, dataConnectorTransport: request => {
            if (ownRefresh && request.dataSourceRef === 'record') {
                beforeRead?.();
                return Promise.resolve({data: [freshRecord]});
            }
            if (request.dataSourceRef !== 'writer') throw new Error('Unexpected fixture request');
            writes.push(request);
            return new Promise((resolve, reject) => {completeWrite = resolve; failWrite = reject;});
        }}} connectorConfig={{window: {service: {uri: '/fixture/window'}}}}>
        <ForgeThemeProvider themeId={theme} componentSystem="shared" mode={mode}>
            <WindowContent window={{windowId, windowKey: 'fixture'}} selectedMetadata={metadata}/>
        </ForgeThemeProvider>
    </SettingProvider>));
    const context = getWindowContext(windowId);
    expect(context, host.innerHTML).toBeTruthy();
    const record = context.Context('record');
    await settle(() => {
        const saved = {...(ownRefresh ? {id: 7} : {}), name: 'Saved', writable};
        if (ownRefresh) {
            record.signals.collection.value = [saved];
            record.signals.selection.value = {selected: saved, rowIndex: 0};
        }
        record.handlers.dataSource.setFormData({values: saved});
        record.handlers.dataSource.resetFormDirty();
    });
    const open = () => settle(() => context.handlers.window.openDialog({...(ownRefresh ? {context: record} : {}), execution: {args: ['settings']}}));
    const drawer = () => document.querySelector('.forge-details-drawer[role="dialog"]');
    const button = label => [...(drawer()?.querySelectorAll('button') || [])].find(entry => entry.textContent.trim() === label);
    const edit = name => settle(() => record.handlers.dataSource.setFormField({item: {dataField: 'name'}, value: name}));
    return {context, record, validation, reset, writes, settle, open, drawer, button, edit,
        commandState: () => getMutationCommandState(record, spec.submit),
        refreshed: value => {freshRecord = value;}, beforeRead: callback => {beforeRead = callback;},
        complete: value => settle(() => completeWrite(value)), fail: error => settle(() => failWrite(error)),
        cleanup: async () => {await settle(() => root.unmount()); host.remove(); removeSignalsForKey(windowId);}};
}

it.each([['design-system-2', 'light'], ['design-system-2', 'dark'], ['sample-brand', 'dark']])(
    'keeps the native form validator and retained Cancel in a standalone drawer (%s, %s)', async (theme, mode) => {
        const f = await formDrawerFixture({theme, mode});
        try {
            await f.open();
            expect(f.button('Select')).toBeUndefined();
            expect(f.button('Save')).toBeUndefined();
            expect(f.button('Reset')).toBeUndefined();
            expect(f.drawer().querySelector('[data-forge-part="draft-actions"]')).toBeNull();
            expect(f.button('Apply').closest('.forge-drawer-actions')).toBeTruthy();
            expect(f.button('Apply').disabled).toBe(true);
            await f.edit('');
            expect(f.validation).toHaveBeenCalled();
            expect(f.button('Apply').disabled).toBe(true);
            expect(f.drawer().querySelector('[role="alert"]').textContent).toBe('A name is required.');
            await f.edit('Unsaved');
            expect(f.button('Apply').disabled).toBe(false);
            await f.settle(() => f.button('Cancel').click());
            expect(f.drawer()).toBeNull();
            expect(f.record.handlers.dataSource.getFormData()).toEqual({name: 'Saved', writable: true});
            expect(f.record.signals.formStatus.peek().dirty).toBe(false);
            expect(f.reset).toHaveBeenCalledTimes(1);
            expect(f.writes).toHaveLength(0);
            await f.open();
            expect(f.drawer().querySelector('input').value).toBe('Saved');
        } finally {await f.cleanup();}
    },
);

it('locks user dismissal during save and closes from the confirmed native executor path', async () => {
    const f = await formDrawerFixture();
    try {
        await f.open();
        await f.edit('Changed');
        await f.settle(() => f.button('Apply').click());
        expect(f.writes).toHaveLength(1);
        expect(f.button('Cancel').disabled).toBe(true);
        expect(f.drawer().querySelector('fieldset').disabled).toBe(true);
        expect(f.drawer().querySelector('button[aria-label="Close"]')).toBeNull();
        await f.settle(() => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})));
        expect(f.drawer()).toBeTruthy();
        await f.complete({data: [{id: 7}]});
        expect(f.drawer()).toBeNull();
        expect(f.reset).not.toHaveBeenCalled();
        expect(f.writes).toHaveLength(1);
    } finally {await f.cleanup();}
});

it('keeps discard confirmation in the same drawer and honors a native close veto before resetting', async () => {
    let allowClose = false;
    const f = await formDrawerFixture({confirmDiscard: 'Discard unsaved record changes?', canClose: () => allowClose});
    try {
        await f.open();
        const drawer = f.drawer();
        await f.edit('Changed');
        await f.settle(() => f.button('Cancel').click());
        expect(f.drawer()).toBe(drawer);
        expect(f.drawer().textContent).toContain('Discard unsaved record changes?');
        await f.settle(() => f.button('Keep editing').click());
        expect(f.record.handlers.dataSource.getFormData().name).toBe('Changed');
        await f.settle(() => f.button('Cancel').click());
        await f.settle(() => f.button('Discard changes').click());
        expect(f.drawer()).toBe(drawer);
        expect(f.reset).not.toHaveBeenCalled();
        expect(f.record.handlers.dataSource.getFormData().name).toBe('Changed');
        allowClose = true;
        await f.settle(() => f.button('Cancel').click());
        await f.settle(() => f.button('Discard changes').click());
        expect(f.drawer()).toBeNull();
        expect(f.reset).toHaveBeenCalledTimes(1);
        expect(f.record.handlers.dataSource.getFormData().name).toBe('Saved');
    } finally {await f.cleanup();}
});

it('preserves explicit footer ownership and omits Apply when the original form disallows submission', async () => {
    const explicit = await formDrawerFixture({explicitFooter: true});
    try {
        await explicit.open();
        expect(explicit.button('Custom close')).toBeTruthy();
        expect(explicit.button('Save')).toBeTruthy();
        expect(explicit.button('Reset')).toBeTruthy();
        expect(explicit.button('Apply')).toBeUndefined();
    } finally {await explicit.cleanup();}
    const readOnly = await formDrawerFixture({writable: false});
    try {
        await readOnly.open();
        expect(readOnly.button('Apply')).toBeUndefined();
        await readOnly.settle(() => readOnly.button('Cancel').click());
        expect(readOnly.drawer()).toBeNull();
        expect(readOnly.writes).toHaveLength(0);
    } finally {await readOnly.cleanup();}
});

it.each([['design-system-2', 'light', false], ['design-system-2', 'dark', false], ['sample-brand', 'dark', true]])(
    'places a nominated draft form’s Reset and Save in the shared footer (%s, %s)', async (theme, mode, explicitFooter) => {
        const f = await formDrawerFixture({theme, mode, explicitFooter, footerDraft: true,
            confirmDiscard: 'Discard unsaved record changes?'});
        try {
            await f.open();
            const footer = f.drawer().querySelector('.forge-drawer-actions');
            expect([...footer.querySelectorAll('button')].map(button => button.textContent.trim()))
                .toEqual(explicitFooter ? ['Reset', 'Custom close', 'Save'] : ['Reset', 'Save']);
            expect(f.drawer().querySelector('button[aria-label="Close"]')).toBeTruthy();
            expect(f.drawer().textContent).not.toContain('No unsaved changes');
            expect(f.drawer().querySelector('.forge-drawer-body .forge-draft-form--editor')).toBeTruthy();
            expect(footer.querySelector('.forge-drawer-draft-leading button')).toBe(f.button('Reset'));
            expect(f.drawer().querySelector('.forge-drawer-body button')).toBeNull();
            expect(f.button('Reset').disabled).toBe(true);
            expect(f.button('Save').disabled).toBe(true);
            await f.edit('');
            expect(f.button('Save').disabled).toBe(true);
            expect(f.button('Reset').disabled).toBe(false);
            await f.settle(() => f.button('Reset').click());
            expect(f.record.handlers.dataSource.getFormData().name).toBe('');
            const confirm = [...document.querySelectorAll('[role="alertdialog"] button')]
                .find(button => button.textContent.trim() === 'Reset');
            expect(confirm).toBeTruthy();
            await f.settle(() => confirm.click());
            expect(f.record.handlers.dataSource.getFormData().name).toBe('Saved');
            expect(f.reset).toHaveBeenCalledTimes(1);
            expect(f.writes).toHaveLength(0);
            await f.edit('Changed');
            await f.settle(() => f.button('Save').click());
            expect(f.writes).toHaveLength(1);
            expect(f.button('Reset').disabled).toBe(true);
            expect(f.drawer().querySelector('button[aria-label="Close"]')).toBeNull();
            await f.settle(() => f.drawer().querySelector('input').dispatchEvent(
                new KeyboardEvent('keydown', {key: 'Escape', keyCode: 27, bubbles: true})));
            expect(f.drawer()).toBeTruthy();
            await f.complete({data: [{id: 7}]});
            expect(f.drawer()).toBeTruthy();
            expect(f.reset).toHaveBeenCalledTimes(1);
        } finally {await f.cleanup();}
    },
);

it.each(['close', 'escape'])('keeps the draft review prompt when dismissing a shared-footer drawer with %s', async path => {
    const f = await formDrawerFixture({footerDraft: true, confirmDiscard: 'Discard unsaved record changes?'});
    try {
        await f.open();
        const drawer = f.drawer();
        await f.edit('Changed');
        const dismiss = () => path === 'close' ? drawer.querySelector('button[aria-label="Close"]').click()
            : drawer.querySelector('input').dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', keyCode: 27, bubbles: true}));
        await f.settle(dismiss);
        expect(f.drawer()).toBe(drawer);
        expect(f.button('Save')).toBeUndefined();
        expect(f.drawer().querySelector('[role="alert"]').textContent).toBe('Discard unsaved record changes?');
        await f.settle(() => f.button('Keep editing').click());
        expect(f.record.handlers.dataSource.getFormData().name).toBe('Changed');
        await f.settle(dismiss);
        await f.settle(() => f.button('Discard changes').click());
        expect(f.drawer()).toBeNull();
        expect(f.reset).toHaveBeenCalledTimes(1);
        expect(f.writes).toHaveLength(0);
    } finally {await f.cleanup();}
});

it.each(['failed', 'indeterminate'])('retains the native draft and outcome controls when Apply is %s', async outcome => {
    const f = await formDrawerFixture();
    try {
        await f.open();
        await f.edit('Changed');
        await f.settle(() => f.button('Apply').click());
        if (outcome === 'failed') await f.fail(Object.assign(new Error('Synthetic version conflict'), {status: 409}));
        else await f.complete({message: 'No confirmed receipt'});
        expect(f.drawer()).toBeTruthy();
        expect(f.record.handlers.dataSource.getFormData().name).toBe('Changed');
        expect(f.reset).not.toHaveBeenCalled();
        expect(f.writes).toHaveLength(1);
        if (outcome === 'failed') {
            expect(f.drawer().textContent).toContain('Synthetic version conflict');
            expect(f.button('Cancel').disabled).toBe(false);
            expect(f.drawer().querySelector('fieldset').disabled).toBe(false);
            expect(f.button('Apply').disabled).toBe(false);
        } else {
            expect(f.drawer().querySelector('[data-command-phase="indeterminate"]')).toBeTruthy();
            expect(f.button('Cancel').disabled).toBe(true);
            expect(f.drawer().querySelector('fieldset').disabled).toBe(true);
        }
    } finally {await f.cleanup();}
});

it('serializes async user dismissal and refuses to discard a reopened presentation', async () => {
    let resolveClose;
    const closing = vi.fn(() => new Promise(resolve => {resolveClose = resolve;}));
    const f = await formDrawerFixture({canClose: closing});
    try {
        await f.open();
        await f.edit('Changed');
        await f.settle(() => f.button('Cancel').click());
        expect(closing).toHaveBeenCalledTimes(1);
        expect(f.button('Cancel').disabled).toBe(true);
        expect(f.button('Apply').disabled).toBe(true);
        expect(f.drawer().querySelector('fieldset').disabled).toBe(true);
        await f.settle(() => {
            f.button('Cancel').click();
            document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
        });
        expect(closing).toHaveBeenCalledTimes(1);
        await f.settle(() => {
            f.context.handlers.window.closeDialog({dialogId: 'settings'});
            f.context.handlers.window.openDialog({execution: {args: ['settings']}});
        });
        expect(f.button('Cancel').disabled).toBe(false);
        expect(f.button('Apply').disabled).toBe(false);
        expect(f.drawer().querySelector('fieldset').disabled).toBe(false);
        await f.settle(() => resolveClose(true));
        expect(f.drawer()).toBeTruthy();
        expect(f.record.handlers.dataSource.getFormData().name).toBe('Changed');
        expect(f.reset).not.toHaveBeenCalled();
        expect(f.writes).toHaveLength(0);
    } finally {await f.cleanup();}
});

it.each([['design-system-2', 'light'], ['design-system-2', 'dark'], ['sample-brand', 'dark']])(
    'closes after its own acknowledged keyed record refresh (%s, %s)', async (theme, mode) => {
        const f = await formDrawerFixture({theme, mode, ownRefresh: true});
        try {
            await f.open(); await f.edit('Changed');
            await f.settle(() => f.button('Apply').click());
            await f.complete({data: [{id: 7, name: 'Changed', writable: true}]});
            await vi.waitFor(() => expect(f.commandState().phase).toBe('succeeded'));
            expect(f.drawer()).toBeNull();
            expect(f.commandState().warnings).toEqual([]);
            expect(f.record.signals.selection.peek().selected.id).toBe(7);
            expect(f.record.handlers.dataSource.getFormData().name).toBe('Changed');
            expect(f.writes).toHaveLength(1);
        } finally {await f.cleanup();}
    });

// Actor/epoch changes use the native executor and protected-window fixtures;
// this unprotected window deliberately has no authorization signal.
it.each(['record', 'newer draft', 'unknown key'])(
    'keeps the existing scope guard after an owned refresh: %s', async change => {
        const closing = vi.fn(() => true);
        const f = await formDrawerFixture({ownRefresh: true, keyed: change !== 'unknown key', canClose: closing});
        try {
            await f.open(); await f.edit('Changed');
            await f.settle(() => f.button('Apply').click());
            if (change === 'record') f.refreshed({id: 8, name: 'Other', writable: true});
            if (change === 'newer draft') await f.edit('Newer draft');
            await f.complete({data: [{id: 7, name: 'Changed', writable: true}]});
            await vi.waitFor(() => expect(f.commandState().guarded).toBe(false));
            expect(f.drawer()).toBeTruthy();
            expect(closing).not.toHaveBeenCalled();
            expect(f.writes).toHaveLength(1);
            if (change === 'newer draft') expect(f.record.handlers.dataSource.getFormData().name).toBe('Newer draft');
        } finally {await f.cleanup();}
    });

it('still rejects a same-key selection snapshot change during preparation before any writer', async () => {
    let finishPreparation;
    const prepare = vi.fn(() => new Promise(resolve => {finishPreparation = resolve;}));
    const f = await formDrawerFixture({ownRefresh: true, prepare});
    try {
        await f.open(); await f.edit('Changed');
        await f.settle(() => f.button('Apply').click());
        expect(prepare).toHaveBeenCalledOnce();
        await f.settle(() => {
            f.record.signals.selection.value = {selected: {id: 7, name: 'External change', writable: true}, rowIndex: 0};
            finishPreparation({});
        });
        await vi.waitFor(() => expect(f.commandState().guarded).toBe(false));
        expect(f.writes).toHaveLength(0);
        expect(f.drawer()).toBeTruthy();
    } finally {await f.cleanup();}
});

it.each([
    ['medium', 'min(520px, 100vw)', undefined],
    ['wide', 'min(560px, 100vw)', undefined],
    [undefined, 'min(360px, 100vw)', undefined],
    ['medium', 'min(520px, 100vw)', 'forge-details-drawer-body'],
])('uses the shared drawer size %s (%s) and body class %s', async (drawerSize, width, bodyClassName) => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    HTMLElement.prototype.scrollIntoView ||= function () {};
    const windowId = 'authored-drawer-test';
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const metadata = {
        dataSource: {draft: {id: 'draft', autoFetch: false, backend: {kind: 'inline', rows: []}}},
        view: {content: {id: 'home', dataSourceRef: 'draft', fetchData: false}},
        dialogs: [{
            id: 'edit', title: 'Edit record', dataSourceRef: 'draft', fetchOnOpen: false,
            properties: {presentation: 'action-drawer', drawerSize, bodyClassName, portalClassName: 'example-editor-portal'},
            content: {id: 'editor', items: [{id: 'name', label: 'Name', dataField: 'name', type: 'text'}]},
            actions: [
                {id: 'cancel', label: 'Cancel', close: true},
                {id: 'remove', label: 'Remove record', intent: 'danger', disabled: true,
                    mutationCommand: {dataSourceRef: 'draft'}},
            ],
        }],
    };
    recordDrawerSize.mockClear();
    try {
        await act(async () => {
            root.render(<SettingProvider endpoints={{}} connectorConfig={{window: {service: {uri: '/window'}}}}>
                <WindowContent window={{windowId, windowKey: 'example'}} selectedMetadata={metadata}/>
            </SettingProvider>);
        });
        const context = getWindowContext(windowId);
        await act(async () => {context.handlers.window.openDialog({execution: {args: ['edit']}});});
        const drawer = document.querySelector('.example-editor-portal .forge-list-page-drawer[role="dialog"]');
        expect(drawer?.getAttribute('aria-label')).toBe('Edit record');
        expect(recordDrawerSize).toHaveBeenLastCalledWith(width);
        expect(drawer.querySelector('.forge-drawer-body input')).toBeTruthy();
        if (bodyClassName) {
            expect(drawer.classList.contains('forge-details-drawer')).toBe(true);
            expect(drawer.querySelector('.forge-details-drawer-scroll[aria-label="Settings fields"] input')).toBeTruthy();
        } else {
            expect(drawer.querySelector('.forge-drawer-scroll input')).toBeTruthy();
        }
        const cancel = [...drawer.querySelectorAll('button')].find(button => button.textContent.trim() === 'Cancel');
        expect(cancel?.dataset.forgeVariant).toBe('ghost');
        const destructive = drawer.querySelector('.forge-drawer-actions button[data-forge-variant="danger"]');
        expect(destructive?.textContent.trim()).toBe('Remove record');
        expect(destructive?.disabled).toBe(true);
        await act(async () => {cancel.click();});
        expect(findDialogSignal(windowId + 'Dialogedit')?.peek().open).toBeFalsy();
    } finally {
        await act(async () => {root.unmount();});
        host.remove();
        removeSignalsForKey(windowId);
    }
});


it('prepares postal codes directly from the textarea and preserves saved targeting', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const draft = signal(new Map());
    const entryInvalid = signal(false);
    const staged = vi.fn();
    const rows = new Map();
    let stageSelection;
    const choices = {
        draft, entryInvalid, entry: true, allowed: ['include'], initialValues: ['10001'], retained: () => [], single: {},
        seeds: {include: {allowUS: true}},
        mode: (row, state) => state.get(row.id) || (row.id === '10001' ? 'include' : null),
        change: (entries, mode) => {
            const next = new Map(draft.peek());
            for (const row of entries) {
                if (mode) {
                    rows.set(row.id, row);
                    next.set(row.id, mode);
                } else {
                    rows.delete(row.id);
                    next.delete(row.id);
                }
            }
            draft.value = next;
        },
        registerStage: callback => { stageSelection = callback; },
    };
    const dialog = {
        content: {items: [
            {dataField: 'codes', label: 'Postal codes', properties: {placeholder: '02108, 80209'}},
            {id: 'forecastPostalFormat', value: 'Separate codes with commas.'},
        ]},
        actions: [{intent: 'primary', disabledWhen: {not: {all: [
            {source: 'form', field: 'allowUS', equals: true},
            {source: 'form', field: 'codes', matches: String.raw`^\s*[0-9]{5}(\s*,\s*[0-9]{5})*\s*$`},
        ]}}}],
    };
    const context = {handlers: {dataSource: {getFormData: () => ({existing: true}), setEditedFormData: staged}}};
    const input = value => act(async () => {
        const field = host.querySelector('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, value);
        field.dispatchEvent(new Event('input', {bubbles: true}));
    });
    try {
        await act(async () => root.render(<TargetingChoicePostal choices={choices} context={context} dialog={dialog}/>));
        expect(host.querySelector('label').textContent).toContain('Postal codes');
        expect(host.querySelector('textarea').rows).toBe(4);
        expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Add codes')).toBe(false);
        expect(host.querySelector('.forge-report-targeting-toolbar')).toBeNull();
        expect(host.querySelector('[aria-label="Clear 10001"]')).not.toBeNull();
        await input('02108, invalid');
        expect(host.querySelector('[role="alert"]').textContent).toContain('valid postal codes');
        expect(entryInvalid.value).toBe(true);
        expect(draft.peek().size).toBe(0);

        await input('02108,\n80209, 02108, 10001');
        expect(entryInvalid.value).toBe(false);
        expect([...draft.peek().keys()]).toEqual(['02108', '80209']);
        expect(host.querySelector('.forge-report-targeting-toolbar')).toBeNull();
        expect(host.querySelector('textarea').value).toBe('02108,\n80209, 02108, 10001');
        expect(staged).not.toHaveBeenCalled();

        await input('80209');
        expect([...draft.peek().keys()]).toEqual(['80209']);
        expect(host.querySelector('[aria-label="Clear 10001"]')).not.toBeNull();
        stageSelection([...rows.values()], 'include', choices.seeds.include);
        expect(staged).toHaveBeenCalledWith({values: {existing: true, allowUS: true, codes: '80209'}});
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});
