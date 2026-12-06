import React, {act, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Simulate} from 'react-dom/test-utils';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import AttachmentDialog from './AttachmentDialog.jsx';
import Composer from './Composer.jsx';
import Chat from '../Chat.jsx';
import {signal} from '@preact/signals-react';
import StarterTaskBrowser from './StarterTaskBrowser.jsx';
import useComposerDraft from './useComposerDraft.js';
import {ForgeThemeProvider, ForgeThemeBoundary} from '../ThemeBoundary.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let host, root;
beforeEach(() => {vi.stubGlobal('crypto', {subtle: {digest: vi.fn(async (_algorithm, bytes) => createHash('sha256').update(bytes).digest())}}); sessionStorage.clear(); host = document.createElement('div'); document.body.append(host); root = createRoot(host);});
afterEach(async () => {await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals();});
const render = value => act(async () => root.render(value));
const change = (node, value) => act(async () => Simulate.change(node, {target: {value}}));
const click = node => act(async () => node.click());
const press = (node, key, options = {}) => act(async () => node.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...options})));

describe('document composer and task discovery', () => {
    it('reveals nested chat scrollbars through native scroll capture only for the opted-in theme', async () => {
        const media = vi.fn(() => ({matches: false}));
        vi.stubGlobal('matchMedia', media);
        const context = {
            identity: {windowId: 'example-scroll'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null : undefined,
        };
        const fixture = theme => <ForgeThemeProvider themeId={theme}><ForgeThemeBoundary>
            <Chat context={context} container={{chat: {appearance: 'document'}}}/>
        </ForgeThemeBoundary></ForgeThemeProvider>;
        try {
            await render(fixture('design-system-2'));
            const scroller = document.createElement('pre');
            scroller.style.setProperty('--forge-border-color', '#667788');
            host.querySelector('.chat-feed-stage').append(scroller);
            const own = {id: 'forge-scrollbar-activity', currentTime: 700, effect: {setKeyframes: vi.fn()}, play: vi.fn(), cancel: vi.fn()};
            const unrelated = {id: 'example-content-animation', cancel: vi.fn()};
            scroller.getAnimations = () => [own, unrelated];
            scroller.animate = vi.fn();
            await act(async () => scroller.dispatchEvent(new Event('scroll')));
            expect(scroller.animate).not.toHaveBeenCalled();
            expect(own.effect.setKeyframes.mock.calls[0][0][0].scrollbarColor).toBe('#667788 transparent');
            expect(own.effect.setKeyframes.mock.calls[0][0].at(-1).scrollbarColor).toBe('transparent transparent');
            expect(own.currentTime).toBe(0);
            expect(own.play).toHaveBeenCalledOnce();
            expect(own.cancel).not.toHaveBeenCalled();
            expect(unrelated.cancel).not.toHaveBeenCalled();
            media.mockReturnValue({matches: true});
            await act(async () => scroller.dispatchEvent(new Event('scroll')));
            expect(own.play).toHaveBeenCalledOnce();
            media.mockReturnValue({matches: false});
            await render(fixture('baseline'));
            await act(async () => scroller.dispatchEvent(new Event('scroll')));
            expect(own.play).toHaveBeenCalledOnce();
        } finally {vi.unstubAllGlobals();}
    });

    it.each(['design-system-2','brand-one','brand-two'].flatMap(theme=>['light','dark'].map(mode=>[theme,mode])))('keeps IME, newlines and send behavior in %s %s', async (theme,mode) => {
        const submit = vi.fn();
        await render(<ForgeThemeProvider themeId={theme} mode={mode} componentSystem="shared"><ForgeThemeBoundary><Composer appearance="document" draftKey="a" onSubmit={submit}/></ForgeThemeBoundary></ForgeThemeProvider>);
        const input = host.querySelector('textarea'), send = host.querySelector('[data-testid=chat-composer-send]');
        expect(send.disabled).toBe(true);
        await change(input, '  '); await press(input, 'Enter'); expect(submit).not.toHaveBeenCalled();
        await change(input, 'First line\nSecond line');
        await press(input, 'Enter', {shiftKey: true});
        await press(input, 'Enter', {isComposing: true});
        await press(input, 'Enter', {keyCode: 229});
        expect(submit).not.toHaveBeenCalled();
        await press(input, 'Enter');
        expect(submit).toHaveBeenCalledExactlyOnceWith({content: 'First line\nSecond line', toolNames: []});
        expect(input.value).toBe(''); expect(send.disabled).toBe(true);
        expect(input.dataset.forgeType).toBe('body');
        expect(host.querySelector('.composer-bar-left')).toBeNull();
    });

    it('keeps exact drafts, including an emptied draft, isolated by conversation and across remounts', async () => {
        function Chat({id}) {const [draft, update] = useComposerDraft(id); return <Composer appearance="document" draftKey={id} draftValue={draft} onDraftChange={update}/>;}
        await render(<Chat id="a"/>); await change(host.querySelector('textarea'), '  A\n');
        await render(<Chat id="b"/>); expect(host.querySelector('textarea').value).toBe('');
        await change(host.querySelector('textarea'), 'B');
        await render(<Chat id="a"/>); expect(host.querySelector('textarea').value).toBe('  A\n');
        await change(host.querySelector('textarea'), ''); await render(<Chat id="b"/>);
        expect(host.querySelector('textarea').value).toBe('B');
        await render(<Chat id="a"/>); expect(host.querySelector('textarea').value).toBe('');
        expect(JSON.parse(sessionStorage.getItem('forge.composerDrafts.v1'))).toMatchObject({a: '', b: 'B'});
    });

    it('keeps a later prefill after an ordinary asynchronous submission settles', async () => {
        let finish;
        const submit = vi.fn(() => new Promise(resolve => {finish = resolve;}));
        await render(<Composer appearance="document" draftKey="ordinary" draftValue="First message" onSubmit={submit}/>);
        await press(host.querySelector('textarea'), 'Enter');
        expect(host.querySelector('textarea').value).toBe('');
        await act(async () => window.dispatchEvent(new CustomEvent('forge:composer-prefill', {detail: {prompt: 'Later message'}})));
        await act(async () => finish());
        expect(host.querySelector('textarea').value).toBe('Later message');
    });

    it('focuses the selected task composer without stealing input from another chat', async () => {
        const frames = [];
        const animation = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
            frames.push(callback);
            return frames.length;
        });
        const context = {
            identity: {windowId: 'example-home'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}},
            Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: [
                    {id: 'example-task', title: 'Review an example', prompt: 'Starter request.'},
                ]}) : undefined,
        };
        try {
            await render(<><Composer appearance="document" draftKey="other"/>
                <Chat context={context} container={{chat: {appearance: 'document'}}}/></>);
            const other = host.querySelector('textarea');
            const home = host.querySelector('[data-testid=chat-root]');
            const input = home.querySelector('textarea');
            await click(home.querySelector('.forge-list-item__row'));
            // Run the delayed task-selection focus after an editor has already been focused.
            await act(async () => {
                input.focus();
                frames.splice(0).forEach(callback => callback(0));
            });
            expect(document.activeElement).toBe(input);
            expect(document.activeElement).not.toBe(other);
            await change(input, 'Edited starter request.');
            await click(home.querySelector('.forge-task-back'));
            await click(home.querySelector('.forge-list-item__row'));
            await act(async () => frames.splice(0).forEach(callback => callback(0)));
            expect(document.activeElement).toBe(input);
            expect(input.value).toBe('Edited starter request.');
        } finally {
            animation.mockRestore();
            window.history.replaceState(null, '', '/');
        }
    });

    it('restores an admitted namespace task and blocks its stale draft', async () => {
        const fingerprint = 'a'.repeat(64);
        const task = {id: 'startertask://example/default#review', lookupFingerprint: fingerprint, title: 'Review an example', prompt: 'Review /record.'};
        const Input = ({starterLookup, value, disabled}) => <textarea aria-label="Message" readOnly disabled={disabled}
            data-starter={starterLookup?.id} data-fingerprint={starterLookup?.fingerprint} value={value}/>;
        const context = {
            identity: {windowId: 'example-starter'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}},
            Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, inputComponent: Input, starterTasks: [task]}) : undefined,
        };
        const chat = () => <Chat context={context} container={{chat: {appearance: 'document'}}}/>;
        try {
            await render(chat());
            await click(host.querySelector('.forge-list-item__row'));
            expect(host.querySelector('textarea').dataset.starter).toBe(task.id);
            expect(host.querySelector('textarea').dataset.fingerprint).toBe(fingerprint);
            expect(host.querySelector('textarea').value).toBe(task.prompt);
            await render(null);
            await render(chat());
            expect(host.querySelector('textarea').value).toBe(task.prompt);
            task.lookupFingerprint = 'b'.repeat(64);
            await render(chat());
            expect(host.querySelector('textarea').disabled).toBe(true);
            expect(host.querySelector('[role="status"]').textContent).toContain('This task has changed');
            await click(host.querySelector('.forge-task-back'));
            expect(host.querySelector('textarea').disabled).toBe(false);
            expect(new URLSearchParams(window.location.search).has('starterFingerprint')).toBe(false);
        } finally {
            window.history.replaceState(null, '', '/');
        }
    });

    it.each(['local-task', 'custom#owned-task'])('restores %s only while it remains in the current task catalog', async id => {
        const task = {id, title: 'Plan a summary', prompt: 'Plan a weekly summary.'};
        let tasks = [task];
        const context = {
            identity: {windowId: 'local-starter'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: tasks}) : undefined,
        };
        const chat = () => <Chat context={context} container={{chat: {appearance: 'document'}}}/>;
        try {
            await render(chat());
            await click(host.querySelector('.forge-list-item__row'));
            await change(host.querySelector('textarea'), 'Edited local draft.');
            await render(null);
            await render(chat());
            expect(host.querySelector('textarea').value).toBe('Edited local draft.');
            expect(host.querySelector('textarea').disabled).toBe(false);
            tasks = [];
            await render(chat());
            expect(host.querySelector('textarea').disabled).toBe(true);
            expect(host.querySelector('textarea').value).toBe('');
            expect(host.querySelector('[role="status"]').textContent).toContain('unavailable');
        } finally {
            window.history.replaceState(null, '', '/');
        }
    });

    it.each(['Keep my draft', 'Use updated template'])('reviews changed local templates with %s without losing the prior draft', async choice => {
        let task = {id: 'custom#summary', title: 'Plan a summary', prompt: 'Original template.'};
        const submit = vi.fn().mockResolvedValue(undefined);
        const context = {
            identity: {windowId: 'versioned-local-task'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.submitMessage' ? submit
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: [task]}) : undefined,
        };
        const chat = () => <Chat context={context} container={{chat: {appearance: 'document', on: [{event: 'onSubmit', handler: 'chat.submitMessage'}]}}}/>;
        try {
            await render(chat());
            await click(host.querySelector('.forge-list-item__row'));
            const oldFingerprint = new URLSearchParams(window.location.search).get('starterFingerprint');
            expect(oldFingerprint).toMatch(/^[a-f0-9]{64}$/);
            await change(host.querySelector('textarea'), 'My edited draft.');
            await click(host.querySelector('.forge-task-back'));
            task = {...task, prompt: 'Updated template.'};
            await render(chat());
            await click(host.querySelector('.forge-list-item__row'));
            expect(host.querySelector('textarea').value).toBe('My edited draft.');
            expect(host.querySelector('textarea').disabled).toBe(true);
            expect(host.textContent).toContain('This template has changed');
            await render(null); await render(chat());
            expect(host.querySelector('textarea').disabled).toBe(true);
            await click(Array.from(host.querySelectorAll('button')).find(button => button.textContent === choice));
            const expected = choice === 'Keep my draft' ? 'My edited draft.' : task.prompt;
            expect(host.querySelector('textarea').value).toBe(expected);
            expect(host.querySelector('textarea').disabled).toBe(false);
            expect(JSON.parse(sessionStorage.getItem('forge.composerDrafts.v1'))[`starter:${task.id}:${oldFingerprint}`]).toBe('My edited draft.');
            await render(null); await render(chat());
            expect(host.querySelector('textarea').value).toBe(expected);
            expect(host.querySelector('textarea').disabled).toBe(false);
            const digests = crypto.subtle.digest.mock.calls.length;
            await render(chat()); await render(chat());
            expect(crypto.subtle.digest).toHaveBeenCalledTimes(digests);
            await press(host.querySelector('textarea'), 'Enter');
            expect(submit).toHaveBeenCalledTimes(1);
            expect(submit.mock.calls[0][0].message.content).toBe(expected);
            expect(submit.mock.calls[0][0].message).not.toHaveProperty('starterTask');
            await change(host.querySelector('textarea'), 'Newer edited draft.');
            await act(async () => {
                window.history.replaceState(null, '', `/?starter=${encodeURIComponent(task.id)}&starterFingerprint=${oldFingerprint}`);
                window.dispatchEvent(new PopStateEvent('popstate'));
            });
            expect(host.querySelector('textarea').disabled).toBe(true);
            expect(host.textContent).not.toContain('Keep my draft');
            await click(Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Continue saved draft'));
            expect(host.querySelector('textarea').value).toBe('Newer edited draft.');
            task = {...task, prompt: 'Original template.'};
            await render(chat());
            await click(Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Continue saved draft'));
            expect(host.querySelector('textarea').value).toBe('My edited draft.');
            const newer = JSON.parse(sessionStorage.getItem('forge.composerDrafts.v1'));
            expect(Object.values(newer)).toContain('Newer edited draft.');
        } finally {window.history.replaceState(null, '', '/');}
    });

    it.each([false, true])('initializes a versioned local URL with no saved draft (changed: %s)', async changed => {
        const task = {id: 'local-task', title: 'Plan', prompt: 'Current template.'};
        const fingerprint = createHash('sha256').update(JSON.stringify([task.id, '', task.title, task.prompt])).digest('hex');
        window.history.replaceState(null, '', `/?starter=local-task&starterFingerprint=${changed ? 'f'.repeat(64) : fingerprint}`);
        const context = {
            identity: {windowId: 'new-session-local-task'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: [task]}) : undefined,
        };
        try {
            await render(<Chat context={context} container={{chat: {appearance: 'document'}}}/>);
            if (changed) {
                expect(host.textContent).toContain('No earlier draft');
                expect(host.textContent).not.toContain('Keep my draft');
                await click(Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Use updated template'));
            }
            expect(host.querySelector('textarea').value).toBe(task.prompt);
            expect(host.querySelector('textarea').disabled).toBe(false);
        } finally {window.history.replaceState(null, '', '/');}
    });

    it('offers recovery for an unversioned local draft and keeps an intentionally emptied draft', async () => {
        const task = {id: 'custom#legacy', title: 'Legacy task', prompt: 'New template.'};
        sessionStorage.setItem('forge.composerDrafts.v1', JSON.stringify({[`starter:${task.id}`]: ''}));
        window.history.replaceState(null, '', '/?starter=custom%23legacy');
        const context = {
            identity: {windowId: 'legacy-local-task'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: [task]}) : undefined,
        };
        try {
            await render(<Chat context={context} container={{chat: {appearance: 'document'}}}/>);
            expect(host.textContent).toContain('Choose which prompt');
            await click(Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Keep my draft'));
            expect(host.querySelector('textarea').value).toBe('');
            expect(host.querySelector('textarea').disabled).toBe(false);
            expect(new URLSearchParams(window.location.search).get('starterFingerprint')).toMatch(/^[a-f0-9]{64}$/);
        } finally {window.history.replaceState(null, '', '/');}
    });

    it('prepares only the current selected local template and ignores a superseded digest', async () => {
        const pending = [];
        crypto.subtle.digest.mockImplementation((_algorithm, bytes) => new Promise(resolve => pending.push(() => resolve(createHash('sha256').update(bytes).digest()))));
        let task = {id: 'local-task', title: 'Plan', prompt: 'First template.'};
        const context = {
            identity: {windowId: 'pending-local-task'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: [task]}) : undefined,
        };
        const chat = () => <Chat context={context} container={{chat: {appearance: 'document'}}}/>;
        try {
            await render(chat()); expect(crypto.subtle.digest).not.toHaveBeenCalled();
            await click(host.querySelector('.forge-list-item__row'));
            expect(host.querySelector('textarea').disabled).toBe(true);
            expect(host.textContent).toContain('Loading this task');
            task = {...task, prompt: 'Second template.'}; await render(chat());
            expect(pending).toHaveLength(2);
            await act(async () => pending[0]());
            expect(host.querySelector('textarea').disabled).toBe(true);
            await act(async () => pending[1]());
            expect(host.querySelector('textarea').value).toBe(task.prompt);
            expect(host.querySelector('textarea').disabled).toBe(false);
        } finally {window.history.replaceState(null, '', '/');}
    });

    it('keeps the existing in-memory draft usable when session storage cannot be written', async () => {
        const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {throw new Error('Storage unavailable');});
        const task = {id: 'local-task', title: 'Plan', prompt: 'Plan a summary.'};
        const context = {
            identity: {windowId: 'memory-local-task'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: [task]}) : undefined,
        };
        try {
            await render(<Chat context={context} container={{chat: {appearance: 'document'}}}/>);
            await click(host.querySelector('.forge-list-item__row'));
            expect(host.querySelector('textarea').value).toBe(task.prompt);
            expect(host.querySelector('textarea').disabled).toBe(false);
            await change(host.querySelector('textarea'), 'Memory draft.');
            await click(host.querySelector('.forge-task-back'));
            await click(host.querySelector('.forge-list-item__row'));
            expect(host.querySelector('textarea').value).toBe('Memory draft.');
            expect(host.querySelector('textarea').disabled).toBe(false);
        } finally {storage.mockRestore(); window.history.replaceState(null, '', '/');}
    });

    it('explains missing Web Crypto instead of suggesting an ineffective reload', async () => {
        vi.stubGlobal('crypto', {});
        const context = {
            identity: {windowId: 'insecure-local-task'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: [{id: 'local-task', title: 'Plan', prompt: 'Plan a summary.'}]}) : undefined,
        };
        try {
            await render(<Chat context={context} container={{chat: {appearance: 'document'}}}/>);
            await click(host.querySelector('.forge-list-item__row'));
            expect(host.querySelector('textarea').disabled).toBe(true);
            expect(host.querySelector('[role=alert]').textContent).toContain('HTTPS or localhost');
        } finally {window.history.replaceState(null, '', '/');}
    });

    it('keeps local task submission disabled when fingerprint preparation fails', async () => {
        crypto.subtle.digest.mockRejectedValue(new Error('Unavailable crypto'));
        const context = {
            identity: {windowId: 'failed-local-task'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: [{id: 'local-task', title: 'Plan', prompt: 'Plan a summary.'}]}) : undefined,
        };
        try {
            await render(<Chat context={context} container={{chat: {appearance: 'document'}}}/>);
            await click(host.querySelector('.forge-list-item__row'));
            expect(host.querySelector('textarea').disabled).toBe(true);
            expect(host.querySelector('[role=alert]').textContent).toContain('Could not prepare this task');
        } finally {window.history.replaceState(null, '', '/');}
    });

    it('distinguishes a pending task catalog from an unavailable selected task', async () => {
        const form = signal({starterTaskPresentationReady: false});
        const meta = {signals: {form}};
        const context = {
            identity: {windowId: 'pending-starter'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}}, Context: name => name === 'meta' ? meta : null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, starterTasks: []}) : undefined,
        };
        try {
            window.history.replaceState(null, '', '/?starter=custom%23owned-task');
            await render(<Chat context={context} container={{chat: {appearance: 'document'}}}/>);
            expect(host.querySelector('textarea').disabled).toBe(true);
            expect(host.querySelector('[role="status"]').textContent).toBe('Loading this task…');
            await act(async () => {form.value = {starterTaskPresentationReady: true, starterTasks: []};});
            expect(host.querySelector('[role="status"]').textContent).toContain('unavailable');
        } finally {
            window.history.replaceState(null, '', '/');
        }
    });

    it.each([
        {description: 'clears the accepted draft and attachment after a rejected first submit', laterDraft: ''},
        {description: 'keeps a later native file and prefill when the submitted snapshot is accepted', laterDraft: 'Text for the next message.'},
    ])('$description', async ({laterDraft}) => {
        const task = {id: 'startertask://example/default#review', lookupFingerprint: 'a'.repeat(64), title: 'Review an example', prompt: 'Review the selected record.'};
        const draftKey = `starter:${task.id}:${task.lookupFingerprint}`;
        const witness = {token: '@{record:1 "One"}', pickerRoot: {version: '1', contentFingerprint: 'b'.repeat(64)}};
        const Input = ({value, onValueResolver, onKeyDown, disabled}) => {
            React.useLayoutEffect(() => onValueResolver(() => ({content: value, lookupSelections: [witness]})), [onValueResolver, value]);
            return <textarea aria-label="Message" readOnly value={value} disabled={disabled} onKeyDown={onKeyDown}/>;
        };
        let conversationId = '';
        let current;
        const submit = vi.fn(request => new Promise((resolve, reject) => {current = {request, resolve, reject};}));
        const setFormField = vi.fn();
        const context = {
            identity: {windowId: 'example-starter-submit'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {}, dataSource: {setFormField}},
            Context: () => null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null : name === 'chat.submitMessage' ? submit
                : name === 'chat.resolveComposerProps' ? () => ({commandCenter: true, conversationId, inputComponent: Input, starterTasks: [task]}) : undefined,
        };
        const chat = () => <Chat context={context} container={{chat: {appearance: 'document', showUpload: true,
            on: [{event: 'onSubmit', handler: 'chat.submitMessage'}]}}}/>;
        class UploadRequest {
            upload = {};
            open() {}
            send(form) {
                this.readyState = 4;
                this.status = 200;
                this.responseText = JSON.stringify({uri: 'file://synthetic', name: form.get('name')});
                this.onreadystatechange();
            }
        }
        vi.stubGlobal('XMLHttpRequest', UploadRequest);
        try {
            await render(chat());
            await click(host.querySelector('.forge-list-item__row'));
            const shell = host.querySelector('[data-testid=chat-composer-shell]');
            const dataTransfer = {types: ['Files'], files: [new File(['fixture'], 'Example.txt')]};
            await act(async () => Simulate.drop(shell, {dataTransfer}));
            expect(host.querySelector('[data-testid=chat-attachments]').textContent).toContain('Example.txt');
            await press(host.querySelector('textarea'), 'Enter');
            expect(submit).toHaveBeenCalledTimes(1);
            expect(current.request.message.attachments[0].name).toBe('Example.txt');
            expect(host.querySelector('textarea').value).toBe(task.prompt);
            expect(host.querySelector('[data-testid=chat-composer-send]').disabled).toBe(true);
            await act(async () => current.request.onConversationCreated('first-conversation'));
            conversationId = 'first-conversation';
            await render(chat());
            await act(async () => current.reject(new Error('Queue rejected')));
            expect(host.querySelector('textarea').value).toBe(task.prompt);
            expect(host.querySelector('[data-testid=chat-attachments]').textContent).toContain('Example.txt');
            await press(host.querySelector('textarea'), 'Enter');
            expect(submit).toHaveBeenCalledTimes(2);
            expect(current.request.message.starterTask.id).toBe(task.id);
            expect(current.request.message.attachments[0].name).toBe('Example.txt');
            if (laterDraft) {
                const fileInput = host.querySelector('input[type=file]');
                Object.defineProperty(fileInput, 'files', {configurable: true, value: [new File(['late fixture'], 'Later.txt')]});
                await act(async () => Simulate.change(fileInput));
                expect(host.querySelector('[data-testid=chat-attachments]').textContent).toContain('Later.txt');
                expect(current.request.message.attachments.map(file => file.name)).toEqual(['Example.txt']);
            }
            await act(async () => {
                if (laterDraft) window.dispatchEvent(new CustomEvent('forge:composer-prefill', {detail: {prompt: laterDraft}}));
                current.request.onAccepted();
                current.resolve();
            });
            expect(host.querySelector('textarea').value).toBe(laterDraft);
            const attachments = host.querySelector('[data-testid=chat-attachments]');
            const drafts = JSON.parse(sessionStorage.getItem('forge.composerDrafts.v1'));
            expect(drafts[draftKey]).toBe('');
            if (laterDraft) {
                expect(attachments.textContent).toContain('Later.txt');
                expect(attachments.textContent).not.toContain('Example.txt');
                expect(drafts[conversationId]).toBe(laterDraft);
            } else expect(attachments).toBeNull();
        } finally {
            vi.unstubAllGlobals();
            window.history.replaceState(null, '', '/');
        }
    });

    it('groups real selector callbacks under Tools and returns focus on Escape', async () => {
        const agent = vi.fn(), model = vi.fn(), reasoning = vi.fn(), attach = vi.fn();
        await render(<Composer appearance="document" draftKey="a" showUpload onOpenAttach={attach}
            agentOptions={[{value: 'a', label: 'Agent A'}, {value: 'b', label: 'Agent B'}]} agentValue="a" onAgentChange={agent}
            modelOptions={[{value: 'm', label: 'Model M'}]} modelValue="m" onModelChange={model}
            reasoningOptions={[{value: 'low', label: 'Low'}]} onReasoningChange={reasoning}/>);
        const tools = host.querySelector('button[aria-label=Tools]');
        expect(tools.getAttribute('aria-haspopup')).toBe('dialog');
        tools.focus(); await click(tools);
        // Tools reuses the shared field group, not composer-specific field markup.
        const fields = document.querySelector('[role=dialog][aria-label=Tools] > .forge-menu-fields');
        expect(fields).not.toBeNull();
        expect([...fields.querySelectorAll('.forge-menu-field > span')].map(caption => caption.textContent)).toEqual(['Agent', 'Model', 'Reasoning']);
        expect(document.querySelector('.forge-composer-setting')).toBeNull();
        const choose = async (label, text) => {
            await click(document.querySelector(`[role=dialog][aria-label=Tools] button[aria-label="${label}"]`));
            const list = document.querySelector(`.forge-dropdown-menu [role=listbox][aria-label="${label}"]`);
            await click([...list.querySelectorAll('[role=option]')].find(option => option.textContent === text).querySelector('a'));
        };
        await choose('Agent', 'Agent B'); expect(agent).toHaveBeenCalledWith('b');
        await choose('Model', 'Model M'); expect(model).toHaveBeenCalledWith('m');
        await choose('Reasoning', 'Low'); expect(reasoning).toHaveBeenCalledWith('low');
        await press(document.querySelector('[role=dialog][aria-label=Tools] button[aria-label=Reasoning]'), 'Escape', {keyCode:27,which:27});
        await act(() => new Promise(resolve => setTimeout(resolve,350)));
        expect(tools.getAttribute('aria-expanded')).toBe('false'); expect(document.activeElement).toBe(tools);
        await click(tools); await press(tools, 'Escape');
        expect(tools.getAttribute('aria-expanded')).toBe('false');
        await act(() => new Promise(resolve => setTimeout(resolve,350)));
        await click(host.querySelector('button[aria-label="Add photos or files"]'));
        await click(document.querySelector('[role=menu][aria-label=Attachments] .bp6-menu-item'));
        expect(attach).toHaveBeenCalledOnce();
    });

    it.each(['design-system-2','brand-one','brand-two'].flatMap(theme=>['light','dark'].map(mode=>[theme,mode])))('keeps native Tools callbacks and drafts in %s %s including the legacy profile boundary', async (profile,mode) => {
        const agent = vi.fn(), model = vi.fn(), reasoning = vi.fn();
        const fixture = (themeId,componentSystem) => <ForgeThemeProvider themeId={themeId} mode={mode} componentSystem={componentSystem}><ForgeThemeBoundary>
            <Composer appearance="document" draftKey="themed-tools"
                agentOptions={[{value: 'a', label: 'Agent A'}, {value: 'b', label: 'Agent B'}, {value: 'c', label: 'Unavailable agent', disabled: true}]} agentValue="a" onAgentChange={agent}
                modelOptions={[{value: 'm', label: 'Model M'}, {value: 'n', label: 'Model N'}]} modelValue="m" onModelChange={model}
                reasoningOptions={[{value: 'low', label: 'Low'}, {value: 'high', label: 'High'}]} onReasoningChange={reasoning}/>
        </ForgeThemeBoundary></ForgeThemeProvider>;
        await render(fixture(profile,'shared'));
        await change(host.querySelector('textarea'), 'Keep this draft');
        const tools = host.querySelector('button[aria-label=Tools]');
        await click(tools);
        const panel = () => document.querySelector('[role=dialog][aria-label=Tools]');
        const menu = label => document.querySelector(`.forge-dropdown-menu [role=listbox][aria-label="${label}"]`);
        const trigger = label => panel().querySelector(`button[aria-label="${label}"]`);
        expect(panel().querySelector('select')).toBeNull();
        await click(trigger('Agent'));
        expect(menu('Agent').closest('[data-forge-component-system="shared"]')).not.toBeNull();
        expect(menu('Agent').querySelector('[aria-selected=true]').textContent).toBe('Agent A');
        expect([...menu('Agent').querySelectorAll('[role=option]')].find(option => option.textContent === 'Unavailable agent').querySelector('[aria-disabled=true]')).not.toBeNull();
        await click([...menu('Agent').querySelectorAll('[role=option]')].find(option => option.textContent === 'Agent B').querySelector('a'));
        expect(agent).toHaveBeenCalledExactlyOnceWith('b');
        expect(tools.getAttribute('aria-expanded')).toBe('true');
        await click(trigger('Model'));
        await press(menu('Model'), 'ArrowDown', {keyCode: 40, which: 40});
        await press(menu('Model'), 'Enter', {keyCode: 13, which: 13});
        await act(async () => menu('Model').dispatchEvent(new KeyboardEvent('keyup', {key: 'Enter', keyCode: 13, which: 13, bubbles: true})));
        expect(model).toHaveBeenCalledExactlyOnceWith('n');
        expect(tools.getAttribute('aria-expanded')).toBe('true');
        await click(trigger('Reasoning'));
        expect(menu('Reasoning').querySelector('[aria-selected=true]').textContent).toBe('Default');
        await click([...menu('Reasoning').querySelectorAll('[role=option]')].find(option => option.textContent === 'High').querySelector('a'));
        expect(reasoning).toHaveBeenCalledExactlyOnceWith('high');
        expect(host.querySelector('textarea').value).toBe('Keep this draft');
        await press(trigger('Reasoning'), 'Escape', {keyCode: 27, which: 27});
        await act(() => new Promise(resolve => setTimeout(resolve, 350)));
        expect(tools.getAttribute('aria-expanded')).toBe('false');
        for (const themeId of ['baseline', 'example-neutral-preview', 'example-verification-preview', 'custom-2026-preview']) {
            await render(fixture(themeId));
            await click(tools);
            expect(panel().querySelectorAll('.forge-menu-field')).toHaveLength(3);
            expect(trigger('Agent').textContent).toContain('Agent A');
            await press(trigger('Agent'), 'Escape', {keyCode: 27, which: 27});
            await act(() => new Promise(resolve => setTimeout(resolve, 350)));
        }
    });

    it('preserves stop and queue callbacks while allowing the next draft', async () => {
        const abort = vi.fn(), remove = vi.fn(), steer = vi.fn(), cancel = vi.fn();
        const queued = {id: 'next', preview: 'Queued follow-up'};
        await render(<Composer appearance="document" draftKey="a" commandCenter showAbort onAbort={abort}
            queueRunning queuedTurns={[queued]} onQueueSteer={steer} onQueueCancel={cancel}
            attachments={[{name: 'example.csv'}]} onRemoveAttachment={remove}/>);
        const stop=host.querySelector('[data-testid=chat-composer-abort]');
        expect(host.querySelector('[data-testid=chat-composer-send]')).toBeNull();
        expect(stop.classList.contains('forge-document-send')).toBe(true);
        await click(stop); expect(abort).toHaveBeenCalledOnce();
        await click(host.querySelector('[aria-label="Remove example.csv"]')); expect(remove).toHaveBeenCalledWith(0);
        await click([...host.querySelectorAll('button')].find(button => button.textContent === 'Steer'));
        expect(steer).toHaveBeenCalledWith(queued);
        await click(host.querySelector('[aria-label="Remove queued request"]')); expect(cancel).toHaveBeenCalledWith(queued);
        await change(host.querySelector('textarea'), 'Next question'); expect(host.querySelector('textarea').value).toBe('Next question');
        await render(<Composer appearance="document" draftKey="a" commandCenter showAbort={false} onAbort={abort}/>);
        expect(host.querySelector('[data-testid=chat-composer-abort]')).toBeNull();
        expect(host.querySelector('[data-testid=chat-composer-send]').disabled).toBe(false);
        expect(host.querySelector('textarea').value).toBe('Next question');
    });

    it('saves the full queued edit through the Chat host and never opens a browser prompt', async () => {
        const editQueuedTurn = vi.fn();
        const prompt = vi.fn();
        vi.stubGlobal('prompt', prompt);
        const queued = {id: 'next', preview: 'Short preview', content: 'Full queued request'};
        const conversation = {signals: {form: signal({id: 'test-chat', queuedTurns: [queued]})}};
        const context = {
            identity: {windowId: 'test-queue'},
            signals: {collection: signal([]), control: signal({}), selection: signal(null), message: signal('')},
            handlers: {chat: {editQueuedTurn}},
            Context: name => name === 'conversations' ? conversation : null,
            lookupHandler: name => name === 'chat.renderFeed' ? () => null : undefined,
        };
        await render(<ForgeThemeProvider themeId="design-system-2" componentSystem="shared"><ForgeThemeBoundary>
            <Chat context={context} container={{chat: {appearance: 'document'}}}/>
        </ForgeThemeBoundary></ForgeThemeProvider>);
        const openEditor = async () => {
            await click(host.querySelector('[aria-label="Queued request actions"]'));
            const edit = [...document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent.trim() === 'Edit');
            await click(edit);
            const dialog = document.querySelector('[role="dialog"]');
            expect(dialog.querySelector('textarea').value).toBe(queued.content);
            return dialog;
        };
        const action = (dialog, label) => [...dialog.querySelectorAll('button')].find(item => item.textContent.trim() === label);
        let dialog = await openEditor();
        await change(dialog.querySelector('textarea'), 'Discarded draft');
        await click(action(dialog, 'Cancel'));
        expect(editQueuedTurn).not.toHaveBeenCalled();
        dialog = await openEditor();
        await change(dialog.querySelector('textarea'), ' Edited queued request ');
        await click(action(dialog, 'Save changes'));
        expect(editQueuedTurn).toHaveBeenCalledExactlyOnceWith({context, conversationID: 'test-chat', turnID: 'next', content: 'Edited queued request'});
        expect(prompt).not.toHaveBeenCalled();
    });

    it('shows every authored task, counts/search/recovery and fills without sending', async () => {
        const tasks = Array.from({length: 16}, (_, i) => ({id: `task-${i}`, categoryId: `group-${i % 5}`, title: `Task ${i}`, description: `Description ${i}`, prompt: `Prompt ${i}`}));
        const categories = Array.from({length: 5}, (_, i) => ({id: `group-${i}`, title: `Group ${i}`}));
        const select = vi.fn();
        const renderTasks = (items, theme = {themeId: 'design-system-2'}, tokens) => render(
            <ForgeThemeProvider {...theme}>
                <ForgeThemeBoundary>
                    <div style={tokens}><StarterTaskBrowser tasks={items} categories={categories} onSelect={select}/></div>
                </ForgeThemeBoundary>
            </ForgeThemeProvider>
        );
        await renderTasks(tasks);
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(5);
        expect(host.querySelector('.forge-form-panel-tabs--badges')).not.toBeNull();
        expect(host.querySelectorAll('.forge-task-filters [role="tab"] .forge-count-badge')).toHaveLength(5);
        await click([...host.querySelectorAll('button')].find(button => button.textContent === 'Browse all 16 tasks'));
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(16);
        expect(host.querySelectorAll('.forge-task-group')).toHaveLength(5);
        expect(document.activeElement.tagName).toBe('H1');
        await change(host.querySelector('input[type=search]'), 'no match'); expect(host.textContent).toContain('No tasks match your search');
        expect(host.querySelector('.forge-empty-state[data-forge-tone="muted"] .forge-empty-state__title')?.textContent).toBe('No tasks match your search');
        const searchField = host.querySelector('input[type=search][aria-label="Search tasks"]');
        await act(async () => searchField.focus());
        await change(searchField, 'Description 15');
        await renderTasks(tasks, {themeId: 'baseline'});
        expect(document.activeElement).toBe(searchField);
        await renderTasks(tasks, {themeId: 'sample-brand', mode: 'dark', componentSystem: 'shared'}, {'--forge-control-bg': '#402643'});
        expect(document.activeElement).toBe(searchField);
        expect(searchField.value).toBe('Description 15');
        expect(searchField.closest('[data-forge-theme]').dataset.forgeComponentSystem).toBe('shared');
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(1);
        await click(host.querySelector('.forge-list-item__row'));
        expect(select).toHaveBeenCalledWith(tasks[15], expect.objectContaining({library: true, search: 'Description 15'}));
        const clear = host.querySelector('button[aria-label="Clear search"]');
        expect(clear.dataset.forgeVariant).toBe('ghost');
        expect(clear.querySelector('.lucide-x')).not.toBeNull();
        await click(clear);
        expect(searchField.value).toBe('');
        expect(document.activeElement).toBe(searchField);
        expect(host.querySelector('button[aria-label="Clear search"]')).toBeNull();
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(16);
        await change(host.querySelector('input[type=search]'), 'Group 3');
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(3);
        await change(host.querySelector('input[type=search]'), 'no match');
        await click([...host.querySelectorAll('button')].find(button => button.textContent === 'Show all tasks'));
        expect(document.activeElement).toBe(host.querySelector('input[type=search]'));
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(16);
        await click([...host.querySelectorAll('button')].find(button => button.textContent === 'New Chat'));
        await click(host.querySelectorAll('.forge-task-filters [role="tab"]')[1]);
        await click([...host.querySelectorAll('button')].find(button => button.textContent === 'Browse all 16 tasks'));
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(16);
        await renderTasks([{id: 'report', title: 'Example', resultLabel: 'Saved output'}]);
        await change(host.querySelector('input[type=search]'), 'saved output');
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(1);
    });

    it('keeps uncategorized tasks visible beside declared categories in suggestions and the library', async () => {
        const tasks = [
            {id: 'declared', categoryId: 'published', title: 'Published task', prompt: 'Review a summary.'},
            {id: 'loose', title: 'Loose note', prompt: 'Plan a summary.'},
            {id: 'unmatched', categoryId: 'missing', title: 'Unmatched task', prompt: 'Review a document.'},
        ];
        const select = vi.fn();
        await render(<StarterTaskBrowser tasks={tasks} categories={[{id: 'published', title: 'Published'}]} onSelect={select}/>);
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(2);
        expect(host.textContent).toContain('Loose note');
        await click([...host.querySelectorAll('button')].find(button => button.textContent === 'Browse all 3 tasks'));
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(3);
        expect([...host.querySelectorAll('.forge-task-group h2')].map(node => node.textContent)).toEqual(['Published', 'More']);
        await change(host.querySelector('input[type=search]'), 'Loose note');
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(1);
        await click(host.querySelector('.forge-list-item__row'));
        expect(select).toHaveBeenCalledWith(tasks[1], expect.objectContaining({library: true, search: 'Loose note'}));
        await change(host.querySelector('input[type=search]'), 'More');
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(2);
        await click([...host.querySelectorAll('.forge-task-filters [role=tab]')].find(button => button.textContent.startsWith('More')));
        expect(host.querySelectorAll('.forge-list-item__row')).toHaveLength(2);
        expect(host.querySelector('.forge-task-status').textContent).toBe('2 tasks');
    });

    it('shows preparation, progress, failure recovery and blocks Send until files are ready', async () => {
        const cancel = vi.fn(), retry = vi.fn(), submit = vi.fn();
        const file = new File(['example'], 'Example.csv');
        const view = (status, progress = 0, attachments = []) => <Composer appearance="document" showUpload uploads={[{id:'one',name:file.name,file,status,progress}]}
            attachments={attachments} onCancelUpload={cancel} onRetryUpload={retry} onSubmit={submit}/>;
        await render(view('idle'));
        await change(host.querySelector('textarea'),'Retained draft');
        expect(host.textContent).toContain('Preparing…');
        expect(host.textContent).toContain(file.name);
        expect(host.querySelector('textarea').disabled).toBe(false);
        expect(host.querySelector('[data-testid=chat-composer-send]').disabled).toBe(true);
        await press(host.querySelector('textarea'),'Enter'); expect(submit).not.toHaveBeenCalled();
        await render(view('uploading', .5));
        expect(host.textContent).toContain('Uploading 50%');
        expect(host.querySelector('[role=progressbar]').getAttribute('aria-valuenow')).toBe('50');
        await click(host.querySelector('[aria-label="Cancel upload of Example.csv"]'));
        expect(cancel).toHaveBeenCalledWith('one');
        await render(view('uploading', 1)); expect(host.textContent).toContain('Finishing upload…');
        await render(view('error'));
        expect(host.querySelector('[role=alert]').textContent).toBe('Upload failed');
        await click(host.querySelector('[aria-label="Retry upload of Example.csv"]'));
        expect(retry).toHaveBeenCalledWith(expect.objectContaining({id:'one',file}));
        await click(host.querySelector('[aria-label="Remove failed upload Example.csv"]'));
        expect(cancel).toHaveBeenCalledWith('one');
        await render(view('done',1,[{name:file.name}]));
        expect(host.querySelector('[aria-label="File uploads"]')).toBeNull();
        expect(host.textContent).toContain('CSV spreadsheet');
        expect(host.querySelector('[role=status][aria-label="Example.csv: Ready to send"]')).not.toBeNull();
        expect(host.querySelector('.bp6-progress-bar')).toBeNull();
        expect(host.querySelector('[data-testid=chat-composer-send]').disabled).toBe(false);
        expect(host.querySelector('textarea').value).toBe('Retained draft');
    });

    it('retains attachment elements and file order through out-of-order completion', async () => {
        const remove = vi.fn();
        const files = [{id:'a',name:'First.txt',status:'uploading',progress:.4},{id:'b',name:'Second.txt',status:'uploading',progress:.4}];
        const view = (uploads, attachments) => <Composer appearance="document" showUpload uploads={uploads} attachments={attachments} onRemoveAttachment={remove}/>;
        await render(view(files, []));
        const [first,second] = host.querySelectorAll('.forge-upload-chip');
        await render(view([files[0],{...files[1],status:'done'}],[{name:'Second.txt',uploadId:'b'}]));
        expect([...host.querySelectorAll('.forge-upload-chip')]).toEqual([first,second]);
        await render(view(files.map(file => ({...file,status:'done'})),[{name:'Second.txt',uploadId:'b'},{name:'First.txt',uploadId:'a'}]));
        expect([...host.querySelectorAll('.forge-upload-chip')]).toEqual([first,second]);
        expect(first.textContent).toContain('TXT file');
        expect(first.querySelector('[title="First.txt"]')).not.toBeNull();
        expect(host.querySelector('[role=progressbar]:not([aria-hidden=true])')).toBeNull();
        await click(host.querySelector('[aria-label="Remove First.txt"]'));
        expect(remove).toHaveBeenCalledWith(1);
        await render(view(files.map(file => ({...file,status:'done'})),[{name:'Second.txt',uploadId:'b'}]));
        expect(host.querySelectorAll('.forge-upload-chip')).toHaveLength(1);
        expect(host.querySelector('.forge-upload-chip')).toBe(second);
    });

    it('keeps the shared recipe semantic and rejects hardcoded styling bypasses', () => {
        const css = fs.readFileSync('src/components/chat/documentChat.css', 'utf8');
        const bypass = /#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(|!important|(?:^|[;{])\s*(?:font-size|font-weight|line-height|letter-spacing)\s*:\s*-?\d/i;
        expect(bypass.test(css)).toBe(false); expect(bypass.test('.bad {font-size: 13px}')).toBe(true);
        for (const path of ['./DocumentComposer.jsx', './StarterTaskBrowser.jsx', './AttachmentDialog.jsx']) {
            const source = fs.readFileSync(`src/components/chat/${path.slice(2)}`, 'utf8');
            expect(source).not.toMatch(/IBM Plex|fontSize\s*:|fontFamily\s*:/);
            expect(source).toContain("typographyProps('body')");
        }
    });

    it('uploads dropped files once, keeps the draft and clears nested drag feedback', async () => {
        const upload = vi.fn(), submit = vi.fn();
        await render(<Composer appearance="document" showUpload onDropFiles={upload} onSubmit={submit}/>);
        const shell = host.querySelector('[data-testid=chat-composer-shell]'), input = host.querySelector('textarea');
        await change(input, 'Keep this draft');
        const files = [new File(['example'], 'Example.csv'), new File([], 'Empty.txt')];
        const transfer = {types:['Files'],files,dropEffect:'none'};
        await act(async () => Simulate.dragEnter(shell, {dataTransfer:transfer}));
        await act(async () => Simulate.dragEnter(input, {dataTransfer:transfer}));
        await act(async () => Simulate.dragLeave(input, {dataTransfer:transfer}));
        expect(shell.textContent).toContain('Drop files to upload');
        await act(async () => Simulate.dragOver(input, {dataTransfer:transfer}));
        expect(transfer.dropEffect).toBe('copy');
        await act(async () => Simulate.drop(input, {dataTransfer:transfer}));
        expect(upload).toHaveBeenCalledExactlyOnceWith(files);
        expect(submit).not.toHaveBeenCalled();
        expect(input.value).toBe('Keep this draft');
        expect(shell.textContent).not.toContain('Drop files to upload');
        await act(async () => Simulate.dragEnter(shell, {dataTransfer:transfer}));
        await act(async () => Simulate.dragLeave(shell, {dataTransfer:transfer}));
        expect(shell.textContent).not.toContain('Drop files to upload');
        await act(async () => Simulate.dragEnter(shell, {dataTransfer:transfer}));
        await act(async () => Simulate.dragEnd(shell));
        expect(shell.textContent).not.toContain('Drop files to upload');
    });

    it('leaves text drops alone and blocks empty or unavailable file uploads', async () => {
        const upload = vi.fn();
        const view = props => <Composer appearance="document" showUpload onDropFiles={upload} {...props}/>;
        const drag = async (type, transfer) => {
            const event = new Event(type, {bubbles:true,cancelable:true});
            Object.defineProperty(event, 'dataTransfer', {value:transfer});
            await act(async () => host.querySelector('[data-testid=chat-composer-shell]').dispatchEvent(event));
            return event;
        };
        await render(view({}));
        const text = {types:['text/plain'],files:[]};
        expect((await drag('dragover',text)).defaultPrevented).toBe(false);
        expect((await drag('drop',text)).defaultPrevented).toBe(false);
        const empty = {types:['Files'],files:[],dropEffect:'none'};
        await drag('drop',empty); expect(upload).not.toHaveBeenCalled();
        const file = {types:['Files'],files:[new File(['example'],'Example.csv')],dropEffect:'copy'};
        await drag('dragenter',file);
        expect(host.textContent).toContain('Drop files to upload');
        for (const props of [{disabled:true},{showUpload:false},{onDropFiles:undefined}]) {
            await render(view(props));
            expect(host.textContent).not.toContain('Drop files to upload');
            expect((await drag('dragover',file)).defaultPrevented).toBe(true);
            expect(file.dropEffect).toBe('none');
            expect((await drag('drop',file)).defaultPrevented).toBe(true);
            expect(upload).not.toHaveBeenCalled();
        }
    });
});


describe('attachment dialog', () => {
    const selected = () => document.querySelector('.forge-attachment-dialog');
    const pick = async files => act(async () => Simulate.change(selected().querySelector('input[type=file]'), {target:{files,value:''}}));
    const files = [new File(['example'], 'Example.csv', {lastModified:1}), new File([], 'Empty.txt', {lastModified:2})];

    it('retains native selection, exact-file deduplication, removal, upload and fresh reopen', async () => {
        const upload = vi.fn(), close = vi.fn();
        const view = isOpen => <AttachmentDialog isOpen={isOpen} onSelect={upload} onClose={close}/>;
        await render(view(true));
        const uploadButton = () => [...selected().querySelectorAll('button')].find(node => node.textContent === 'Upload');
        expect(uploadButton().disabled).toBe(true);
        expect(selected().querySelector('input').multiple).toBe(true);
        await pick(files); await pick([files[0]]); await pick([]);
        expect(selected().querySelectorAll('li')).toHaveLength(2);
        expect(selected().textContent).toContain('0 B');
        const changed = new File(['example'], 'Example.csv', {lastModified:3});
        await pick([changed]);
        expect(selected().querySelectorAll('li')).toHaveLength(3);
        await click(selected().querySelector('[aria-label="Remove Empty.txt"]'));
        await click(uploadButton());
        expect(upload).toHaveBeenCalledExactlyOnceWith([files[0], changed]);
        await click([...selected().querySelectorAll('button')].find(node => node.textContent === 'Close'));
        expect(close).toHaveBeenCalledOnce();
        await render(view(false)); await render(view(true));
        expect(selected().querySelectorAll('li')).toHaveLength(0);
        expect(uploadButton().disabled).toBe(true);
    });

    it('retains progress and distinguishes failed, completed and canceled uploads', async () => {
        const view = status => <AttachmentDialog isOpen onClose={() => {}} uploads={[{name:files[0].name,size:files[0].size,status,progress:0.4,error:new Error('Example failure')}]}/>;
        await render(view('uploading')); await pick([files[0]]);
        expect(selected().querySelector('[role=progressbar]').getAttribute('aria-valuenow')).toBe('40');
        expect(selected().querySelector('[role=status]').textContent).toBe('40%');
        await render(view('error')); expect(selected().querySelector('[role=alert]').textContent).toBe('Example failure');
        await render(view('done')); expect(selected().querySelector('[role=status]').textContent).toBe('Uploaded');
        await render(view('aborted')); expect(selected().querySelector('[role=status]').textContent).toBe('Upload canceled');
        expect(selected().querySelector('li').textContent).toContain(files[0].name);
    });

    it('adds dropped files to the picker selection and waits for Upload', async () => {
        const upload = vi.fn();
        const view = isOpen => <AttachmentDialog isOpen={isOpen} onClose={() => {}} onSelect={upload}/>;
        await render(view(true));
        const input = selected().querySelector('input[type=file]');
        const body = selected().querySelector('.bp6-dialog-body');
        const transfer = {types:['Files'],files,dropEffect:'none'};
        await pick([files[0]]);
        await act(async () => Simulate.dragEnter(body, {dataTransfer:transfer}));
        await act(async () => Simulate.dragEnter(input, {dataTransfer:transfer}));
        await act(async () => Simulate.dragLeave(input, {dataTransfer:transfer}));
        expect(selected().textContent).toContain('Release to add files');
        await act(async () => Simulate.dragOver(input, {dataTransfer:transfer}));
        expect(transfer.dropEffect).toBe('copy');
        await act(async () => Simulate.drop(input, {dataTransfer:transfer}));
        expect(selected().querySelectorAll('li')).toHaveLength(2);
        expect(selected().textContent).toContain('2 files selected');
        expect(selected().textContent).toContain('Drop more files here');
        expect(upload).not.toHaveBeenCalled();
        await pick(files);
        expect(selected().querySelectorAll('li')).toHaveLength(2);
        await click(selected().querySelector('[aria-label="Remove Empty.txt"]'));
        expect(selected().textContent).toContain('1 file selected');
        await click([...selected().querySelectorAll('button')].find(node => node.textContent === 'Upload'));
        expect(upload).toHaveBeenCalledExactlyOnceWith([files[0]]);
        await act(async () => Simulate.dragEnter(body, {dataTransfer:transfer}));
        await render(view(false)); await render(view(true));
        expect(selected().querySelectorAll('li')).toHaveLength(0);
        expect(selected().textContent).toContain('Drop files here');
        expect(selected().textContent).not.toContain('Release to add files');
    });

    it('keeps the shared attachment recipe free of local appearance overrides', () => {
        const css = fs.readFileSync('src/components/chat/AttachmentDialog.css', 'utf8');
        expect(css).not.toMatch(/#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(|!important/);
        expect(fs.readFileSync('src/components/chat/AttachmentDialog.jsx', 'utf8')).not.toMatch(/style=|fontSize\s*:|fontFamily\s*:/);
    });
});
