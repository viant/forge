// @vitest-environment jsdom
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {webcrypto} from 'node:crypto';
import {beginPrivateResult, clearPrivateResult, showPrivateResult} from './privateResult.js';
import {clearProtectedWindowState, removeSignalsForKey} from '../store/signals.js';

const id = 'private-window';
const actor = () => ({identity:{windowId:id, protectedWindow:true},
    authorization:{account:{id:11},principal:{subject:'fixture'}}});
let popup;
const original = HTMLDialogElement.prototype.showModal;
beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
    HTMLDialogElement.prototype.showModal = function () { popup = this; };
});
afterEach(() => {
    clearPrivateResult(id);
    popup = undefined;
    if (original) HTMLDialogElement.prototype.showModal = original;
    else delete HTMLDialogElement.prototype.showModal;
    vi.unstubAllGlobals();
});

async function start(context) {
    const publicKey = await beginPrivateResult(id, context);
    const key = await webcrypto.subtle.importKey('spki', Buffer.from(publicKey, 'base64url'),
        {name:'RSA-OAEP', hash:'SHA-256'}, false, ['encrypt']);
    const value = await webcrypto.subtle.encrypt({name:'RSA-OAEP', label:Buffer.from('test-client')},
        key, Buffer.from('synthetic-only'));
    return Buffer.from(value).toString('base64url');
}

it('rejects a different actor, account, client or window', async () => {
    const context = actor(), packet = await start(context);
    const receive = candidate => showPrivateResult(id, candidate, 'test-client', packet);
    const peer = actor();
    peer.authorization.principal.subject = 'peer';
    await expect(receive(peer)).rejects.toThrow();
    peer.authorization.principal.subject = 'fixture';
    peer.authorization.account.id++;
    await expect(receive(peer)).rejects.toThrow();
    await expect(showPrivateResult('other', context, 'test-client', packet)).rejects.toThrow();
    await expect(showPrivateResult(id, context, 'another', packet)).rejects.toThrow();
    expect(popup).toBeUndefined();
});

it('displays once and clears immediately on authorization invalidation', async () => {
    const context = actor(), packet = await start(context);
    await showPrivateResult(id, context, 'test-client', packet);
    const input = popup.querySelector('input');
    expect(input.value).toBe('synthetic-only');
    expect(document.querySelector('input')).toBeNull();
    await expect(showPrivateResult(id, context, 'test-client', packet)).rejects.toThrow();
    clearProtectedWindowState(id);
    expect(input.value).toBe('');
    expect(popup.isConnected).toBe(false);
});

it('drops a late response after the owning window is closed', async () => {
    const context = actor(), packet = await start(context);
    removeSignalsForKey(id);
    await expect(showPrivateResult(id, context, 'test-client', packet)).rejects.toThrow();
    expect(popup).toBeUndefined();
});
