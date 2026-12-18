// Only the ephemeral public key leaves this window. Decrypted values are
// displayed outside the datasource, application signals and action results.
const pending = new Map();
const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));

export function clearPrivateResult(windowId) {
    const item = pending.get(windowId);
    if (!item) return;
    pending.delete(windowId);
    clearTimeout(item.timer);
    window.removeEventListener('pagehide', item.dispose);
    item.key = undefined;
    item.clear?.();
}

function identity(context) {
    const auth = context.signals?.authorization?.peek ? context.signals.authorization.peek() : context.authorization;
    const {subject} = auth?.principal ?? {};
    if (!context.identity?.protectedWindow || !subject || !auth?.account?.id) return null;
    return JSON.stringify([subject, auth.account.id, context.identity.windowId]);
}

export async function beginPrivateResult(windowId, context) {
    const owner = identity(context);
    if (!owner || !windowId || context.identity.windowId !== windowId || pending.has(windowId) ||
        !globalThis.crypto?.subtle || !globalThis.HTMLDialogElement?.prototype.showModal) {
        throw Error('Private display is unavailable. Close any pending result and try again.');
    }
    const item = {owner};
    item.dispose = () => { if (pending.get(windowId) === item) clearPrivateResult(windowId); };
    pending.set(windowId, item);
    item.timer = setTimeout(item.dispose, 60000);
    window.addEventListener('pagehide', item.dispose);
    try {
        const keys = await crypto.subtle.generateKey({
            name: 'RSA-OAEP', modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
        }, false, ['encrypt', 'decrypt']);
        const recipient = encode(await crypto.subtle.exportKey('spki', keys.publicKey));
        if (pending.get(windowId) !== item || identity(context) !== owner) throw Error('Window changed.');
        item.key = keys.privateKey;
        return recipient;
    } catch {
        item.dispose();
        throw Error('Could not prepare private display.');
    }
}

export async function showPrivateResult(windowId, context, label, sealed) {
    const item = pending.get(windowId);
    if (!item?.key || item.owner !== identity(context) || !label || typeof sealed !== 'string' || sealed.length !== 512)
        throw Error('Private result unavailable.');
    const key = item.key;
    item.key = undefined;
    let bytes;
    try {
        bytes = new Uint8Array(await crypto.subtle.decrypt({
            name: 'RSA-OAEP', label: new TextEncoder().encode(label)
        }, key, decode(sealed)));
        if (pending.get(windowId) !== item || item.owner !== identity(context)) throw Error('Window changed.');
        const host = document.createElement('div');
        const root = host.attachShadow({mode: 'closed'});
        const dialog = document.createElement('dialog');
        const heading = document.createElement('h2');
        heading.textContent = 'Save your secret now';
        const info = document.createElement('p');
        info.textContent = 'This secret is shown once. Store it before closing this window.';
        const name = document.createElement('p');
        name.textContent = label;
        const field = document.createElement('input');
        field.readOnly = true;
        field.autocomplete = 'off';
        field.spellcheck = false;
        field.size = 46;
        field.setAttribute('aria-label', 'One-time secret');
        field.value = new TextDecoder('utf-8', {fatal:true}).decode(bytes);
        const close = document.createElement('button');
        close.textContent = 'Close';
        close.onclick = item.dispose;
        dialog.onclose = item.dispose;
        item.clear = () => {
            field.value = '';
            dialog.onclose = close.onclick = null;
            host.remove();
        };
        dialog.append(heading, info, name, field, close);
        root.append(dialog);
        document.body.append(host);
        dialog.showModal();
        field.select();
        clearTimeout(item.timer);
        item.timer = setTimeout(item.dispose, 120000);
    } catch {
        item.dispose();
        throw Error('Private display failed. Verify the operation before retrying.');
    } finally {
        bytes?.fill(0);
    }
}
