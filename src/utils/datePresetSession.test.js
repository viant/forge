import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDatePresetSession} from './datePresetSession.js';

function page() {
    const stored = new Map();
    const storage = () => ({
        getItem: key => stored.get(key) ?? null,
        setItem: (key, value) => stored.set(key, value),
        removeItem: key => stored.delete(key),
    });
    return (binding = 'first', scope = 'one', host = 'host') => {
        const session = createDatePresetSession(host, storage);
        const handle = session.configure(binding, scope);
        return handle && {...handle, manager: session};
    };
}

test('authorized reload restores names only and custom clears just the current choice', () => {
    const open = page();
    const session = open();
    session.write('period', 'week');
    session.write('comparison', 'month');
    assert.equal(open().read('period'), 'week');
    open().write('period', null);
    assert.equal(open().read('period'), undefined);
    assert.equal(open().read('comparison'), 'month');
    open().write('period', {start: '2025-01-01'});
    assert.equal(open().read('period'), undefined);
});

test('missing binding, account switch, new login and explicit logout discard prior choices', () => {
    for (const next of [['', 'one'], ['first', 'two'], ['next', 'one']]) {
        const open = page();
        open().write('period', 'yesterday');
        assert.equal(open(...next)?.read('period'), undefined);
        assert.equal(open().read('period'), undefined);
    }
    const open = page();
    const session = open();
    session.write('period', 'week');
    assert.equal(open('first', 'one', 'other').read('period'), undefined);
    session.manager.clear();
    session.write('period', 'week');
    assert.equal(open().read('period'), undefined);
});

test('an old window cannot read or overwrite a subsequent session', () => {
    const session = page()().manager;
    const old = session.configure('first', 'one');
    const next = session.configure('next', 'one');
    assert.equal(session.configure('next', 'one'), next);
    next.write('period', 'month');
    old.write('period', 'week');
    assert.equal(old.read('period'), undefined);
    assert.equal(next.read('period'), 'month');
});

test('blocked storage does not interrupt a date change', () => {
    const manager = createDatePresetSession('host', () => { throw new Error('unavailable'); });
    const session = manager.configure('first', 'one');
    session.write('period', 'month');
    assert.equal(session.read('period'), undefined);
    manager.clear();
});
