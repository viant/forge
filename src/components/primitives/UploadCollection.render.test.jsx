import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import UploadCollection from './UploadCollection.jsx';

const boundary = vi.hoisted(() => ({renders: [], selected: ''}));
vi.mock('./primitiveMutation.js', () => ({resetMutationCommandState: () => boundary.resets++}));
vi.mock('./MutationCommand.jsx', () => ({
    useMutationCommandState: () => boundary.mutation,
    default: ({disabled, extras, onSettled, renderTrigger}) => {
        boundary.settled = onSettled;
        boundary.renders.push({selected: boundary.selected, disabled, filename: (Array.isArray(extras.files) ? extras.files[0] : extras.files)?.name, transport: extras.transport});
        return <div data-test-upload-action>{renderTrigger({disabled, pending: false, invoke: boundary.invoke})}</div>;
    },
}));
let host, root;
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    boundary.renders = []; boundary.selected = ''; boundary.mutation = {pending:false}; boundary.settled = null; boundary.resets = 0;
    boundary.invoke = vi.fn();
});
afterEach(async () => {await act(async () => root.unmount()); host.remove();});
const spec = {accept: ['.csv'], maxBytes: 100, multiple: false, upload: {dataSourceRef: 'upload'}};
const defaultContext = {};
const render = async (options, context = defaultContext) => act(async () => root.render(<UploadCollection context={context} container={{uploadCollection: {...spec, ...options}}}/>));
const uploadButton = () => host.querySelector('[data-test-upload-action] button');
async function select(file) {
    boundary.selected = file.name;
    await act(async () => {
        const input = host.querySelector('input[type="file"]');
        Object.defineProperty(input, 'files', {configurable: true, value: [file]});
        input.dispatchEvent(new Event('change', {bubbles: true}));
    });
}
const file = (name, size) => ({name, size, type: 'text/csv', arrayBuffer: vi.fn(async () => new Uint8Array(size).buffer)});

it('shows a single filename in the shared picker and invokes the shared secondary Upload action', async () => {
    await render({transport: 'files', upload: {dataSourceRef: 'upload', prepare: 'Upload.transfer'}});
    expect(host.querySelector('.forge-file-control input[type=file]').accept).toBe('.csv');
    expect(uploadButton().dataset.forgeVariant).toBe('secondary');
    expect(uploadButton().disabled).toBe(true);
    const selected = file('audience.csv', 14);
    await select(selected);
    expect(host.querySelector('.forge-file-control').textContent).toContain(selected.name);
    expect(host.querySelector('.forge-upload-collection__files')).toBeNull();
    await act(async () => uploadButton().click());
    expect(boundary.invoke).toHaveBeenCalledOnce();
    expect(selected.arrayBuffer).not.toHaveBeenCalled();
});

it('keeps individual removal controls for multiple files', async () => {
    await render({multiple: true});
    await select(file('first.csv', 10));
    expect(host.querySelector('.forge-upload-collection__files').textContent).toContain('first.csv');
    await act(async () => host.querySelector('.bp6-tag-remove').click());
    expect(uploadButton().disabled).toBe(true);
});

it('starts the native command once after file preparation and hides the manual Upload action', async () => {
    const options = {uploadOnSelect: true, retainOnSuccess: true};
    await render(options);
    expect(uploadButton()).toBeNull();
    expect(boundary.invoke).not.toHaveBeenCalled();
    let finish;
    await select({...file('slow.csv', 1), arrayBuffer: () => new Promise(resolve => {finish = resolve;})});
    expect(boundary.invoke).not.toHaveBeenCalled();
    await act(async () => finish(new Uint8Array([1]).buffer));
    expect(boundary.invoke).toHaveBeenCalledOnce();
    expect(boundary.renders.at(-1).filename).toBe('slow.csv');
    await act(async () => boundary.settled({status: 'failed'}));
    await render(options);
    expect(boundary.invoke).toHaveBeenCalledOnce();
    await select(file('slow.csv', 1));
    expect(boundary.invoke).toHaveBeenCalledTimes(2);
});

it.each([
    ['command identity', {commandId: 'other', dataSourceRef: 'other'}],
    ['authored parameters', {dataSourceRef: 'upload', parameters: [{name: 'parent', in: 'const', location: '7'}]}],
])('requires a new selection after %s changes during encoding', async (_case, upload) => {
    const options = {uploadOnSelect: true};
    await render(options);
    let finish;
    await select({...file('previous.csv', 1), arrayBuffer: () => new Promise(resolve => {finish = resolve;})});
    const updated = {...options, upload};
    await render(updated);
    await act(async () => finish(new Uint8Array([1]).buffer));
    expect(boundary.invoke).not.toHaveBeenCalled();
    await select(file('current.csv', 1));
    expect(boundary.invoke).toHaveBeenCalledOnce();
});

it.each([['Stage file','Stage file'],['','Upload']])('preserves a named icon-only manual trigger for %j', async (label, name) => {
    await render({upload: {dataSourceRef: 'upload', label, className: 'authored-trigger',
        icon: 'lucide:upload', hideLabel: true}});
    const trigger = uploadButton();
    expect(trigger.classList.contains('authored-trigger')).toBe(true);
    expect(trigger.getAttribute('aria-label')).toBe(name);
    expect(trigger.textContent).toBe('');
    expect(trigger.querySelector('svg')).not.toBeNull();
});

it('never automatically submits a rejected file or a cancelled replacement', async () => {
    const options = {uploadOnSelect: true, replaceConfirmation: 'Replace the current file?'};
    await render(options);
    await select(file('invalid.exe', 1));
    expect(boundary.invoke).not.toHaveBeenCalled();
    await act(async () => host.querySelector('button[aria-label="Clear selected file"]').click());
    await select(file('first.csv', 1));
    await select(file('second.csv', 1));
    expect(boundary.invoke).toHaveBeenCalledOnce();
    await dialogButton('Cancel');
    expect(boundary.invoke).toHaveBeenCalledOnce();
    await select(file('second.csv', 1));
    await dialogButton('Replace');
    expect(boundary.invoke).toHaveBeenCalledTimes(2);
    expect(boundary.renders.at(-1).filename).toBe('second.csv');
});

it.each([
    ['wrong.exe', 1, 'unsupported type', 100],
    ['large.csv', 101, 'size limit', 100],
    ['multi-gigabyte.csv', 4_096_000_001, 'size limit', 4_096_000_000],
])('rejects %s before reading its bytes', async (name, size, message, maxBytes) => {
    await render({maxBytes});
    const selected = file(name, size);
    await select(selected);
    expect(selected.arrayBuffer).not.toHaveBeenCalled();
    expect(host.textContent).toContain(message);
    expect(uploadButton().disabled).toBe(true);
});

it('accepts the exact configured byte limit and revalidates selected files when limits change', async () => {
    await render({maxBytes: 99});
    const selected = file('boundary.csv', 100);
    await select(selected);
    expect(selected.arrayBuffer).not.toHaveBeenCalled();
    await render({maxBytes: 100});
    expect(selected.arrayBuffer).toHaveBeenCalledTimes(1);
    expect(uploadButton().disabled).toBe(false);
    expect(boundary.renders.at(-1).filename).toBe('boundary.csv');
});

it('never enables a replacement upload with the previous selection payload', async () => {
    await render();
    await select(file('first.csv', 1));
    expect(uploadButton().disabled).toBe(false);
    let finish;
    const replacement = {...file('replacement.csv', 1), arrayBuffer: () => new Promise(resolve => {finish = resolve;})};
    await select(replacement);
    expect(uploadButton().disabled).toBe(true);
    expect(boundary.renders.filter(entry => entry.selected === replacement.name && !entry.disabled)).toEqual([]);
    await act(async () => finish(new Uint8Array([2]).buffer));
    expect(uploadButton().disabled).toBe(false);
    expect(boundary.renders.at(-1).filename).toBe('replacement.csv');
});

it('passes file references to a preparation command without reading whole-file bytes', async () => {
    await render({transport: 'files', upload: {dataSourceRef: 'upload', prepare: 'Upload.transfer'}});
    const selected = file('references.csv', 10);
    await select(selected);
    expect(selected.arrayBuffer).not.toHaveBeenCalled();
    expect(uploadButton().disabled).toBe(false);
    expect(boundary.renders.at(-1)).toMatchObject({filename: 'references.csv', transport: 'files'});
});

it('rejects file references when no preparation command can consume them', async () => {
    await render({transport: 'files'});
    const selected = file('references.csv', 10);
    await select(selected);
    expect(selected.arrayBuffer).not.toHaveBeenCalled();
    expect(host.textContent).toContain('requires a command preparation handler');
    expect(uploadButton().disabled).toBe(true);
});

it('notifies authored selection and removal handlers with resolved parameters and file metadata', async () => {
    const changed = vi.fn();
    const context = {lookupHandler: name => name === 'Files.changed' ? changed : undefined};
    const parameters = [{name:'review',in:'const',location:'null',codec:{name:'json'}}];
    await act(async () => root.render(<UploadCollection context={context} container={{on:[{event:'onSelectionChange',handler:'Files.changed',parameters}],uploadCollection:spec}}/>));
    const selected=file('first.csv',1);await select(selected);
    expect(changed.mock.calls[0][0]).toMatchObject({operation:'select',files:[{name:'first.csv',size:1,type:'text/csv'}]});
    expect(changed.mock.calls[0][0].files[0].arrayBuffer).toBeUndefined();
    expect(changed.mock.calls[0][0].parameters).toEqual({review:null});
    await act(async () => host.querySelector('button[aria-label="Clear selected file"]').click());
    expect(changed.mock.calls.at(-1)[0]).toMatchObject({operation:'remove',files:[]});
    expect(changed.mock.calls.at(-1)[0].parameters).toEqual({review:null});
});
it.each(['disabledWhen','readOnlyWhen'])('honors container %s for selection, removal and submission', async predicate => {
    const context={handlers:{dataSource:{peekFormData:()=>({blocked:true})}}};
    const container={[predicate]:{source:'form',field:'blocked',equals:true},uploadCollection:spec};
    await act(async () => root.render(<UploadCollection context={context} container={container}/>));
    expect(host.querySelector('input[type=file]').disabled).toBe(true);
    const selected=file('blocked.csv',1);await select(selected);
    expect(selected.arrayBuffer).not.toHaveBeenCalled();
    expect(uploadButton().disabled).toBe(true);
});

async function dialogButton(label) {
    const dialog=document.querySelector('[role="alertdialog"]');expect(dialog).not.toBeNull();
    const button=[...dialog.querySelectorAll('button')].find(item=>item.textContent.trim()===label);expect(button).toBeTruthy();
    await act(async()=>button.click());
}
it('cancelled replacement retains the current file and never reads proposed bytes', async()=>{
    await render({replaceConfirmation:'Replace the selected files?'});
    const first=file('first.csv',1),next=file('next.csv',2);await select(first);await select(next);
    expect(next.arrayBuffer).not.toHaveBeenCalled();expect(host.querySelector('input[type=file]').value).toBe('');
    expect(host.querySelector('.forge-file-control').textContent).toContain(first.name);
    expect(uploadButton().disabled).toBe(true);
    await dialogButton('Cancel');
    expect(boundary.resets).toBe(1);
    expect(next.arrayBuffer).not.toHaveBeenCalled();expect(boundary.renders.at(-1).filename).toBe(first.name);
    expect(uploadButton().disabled).toBe(false);
});
it('confirmation replaces the selection before encoding the proposed file', async()=>{
    const changed=vi.fn(),context={lookupHandler:()=>changed};
    await act(async()=>root.render(<UploadCollection context={context} container={{on:[{event:'onSelectionChange',handler:'Files.changed'}],uploadCollection:{...spec,replaceConfirmation:'Replace the selected files?'}}}/>));
    const first=file('first.csv',1),next=file('next.csv',2);await select(first);await select(next);
    expect(changed).toHaveBeenCalledTimes(1);expect(next.arrayBuffer).not.toHaveBeenCalled();
    await dialogButton('Replace');
    expect(boundary.resets).toBe(2);
    expect(changed).toHaveBeenCalledTimes(2);expect(changed.mock.calls[1][0].files[0].name).toBe(next.name);
    expect(next.arrayBuffer).toHaveBeenCalledTimes(1);expect(boundary.renders.at(-1).filename).toBe(next.name);
});
it.each([true,false])('retainOnSuccess=%s preserves the intended success selection', async retainOnSuccess=>{
    await render({retainOnSuccess});await select(file('first.csv',1));
    await act(async()=>boundary.settled({status:'succeeded'}));
    expect(Boolean(host.querySelector('button[aria-label="Clear selected file"]'))).toBe(retainOnSuccess);
});
it('starting a guarded command dismisses an outstanding replacement without accepting it', async()=>{
    await render({replaceConfirmation:'Replace the selected files?'});
    const first=file('first.csv',1),next=file('next.csv',2);await select(first);await select(next);
    boundary.mutation={phase:'preparing',guarded:true};await render({replaceConfirmation:'Replace the selected files?'});
    expect(next.arrayBuffer).not.toHaveBeenCalled();expect(boundary.renders.at(-1).filename).toBe(first.name);
    expect(host.querySelector('input[type=file]').disabled).toBe(true);
    // A closing portal may remain mounted during its transition. A late click
    // must still be inert rather than accepting the abandoned selection.
    if(document.querySelector('[role="alertdialog"]'))await dialogButton('Replace');
    expect(next.arrayBuffer).not.toHaveBeenCalled();expect(boundary.renders.at(-1).filename).toBe(first.name);
});
it('an empty chooser selection does not remove a retained file', async()=>{
    await render();const first=file('first.csv',1);await select(first);
    await act(async()=>{const input=host.querySelector('input[type=file]');Object.defineProperty(input,'files',{configurable:true,value:[]});input.dispatchEvent(new Event('change',{bubbles:true}));});
    expect(boundary.renders.at(-1).filename).toBe(first.name);
});
