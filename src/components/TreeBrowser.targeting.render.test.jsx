// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {signal} from '@preact/signals-react';
import {expect, it, vi} from 'vitest';
import TreeBrowser, {DrawerTreeChoicesContext} from './TreeBrowser.jsx';
import {TargetingChoicesContext} from './TargetingChoiceList.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('uses the original path labels and selection records in the targeting drill-down', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const rows = [
        {path: ['Website visitors', 'Recent activity', 'Visited this week'], value: '013'},
        {path: ['Website visitors', 'Recent activity', 'Visited this month'], value: '014'},
        {path: ['App activity', 'Opened app'], value: '022'},
    ];
    const setSelected = vi.fn();
    const context = {
        dataSource: {selectionMode: 'multi'},
        signals: {control: signal({loaded: true}), selection: signal({}), message: signal([])},
        handlers: {dataSource: {getCollection: () => rows, setSelected}},
    };
    const draft = signal(new Map());
    let stage;
    const choices = {
        title: 'User Pools', allowed: ['include', 'exclude'], single: {}, draft,
        mode: (row, state) => state.get(row.id),
        retained: () => [],
        registerStage: callback => { stage = callback; },
        change: (entries, mode) => {
            draft.value = new Map(entries.map(row => [row.id, mode]));
            stage(entries);
        },
    };
    const click = name => act(async () => [...host.querySelectorAll('button')]
        .find(button => (button.getAttribute('aria-label') || button.textContent) === name).click());
    try {
        await act(async () => root.render(<TargetingChoicesContext.Provider value={choices}>
            <TreeBrowser context={context} config={{pathField: 'path', valueField: 'value'}} isActive/>
        </TargetingChoicesContext.Provider>));
        await click('Open Website visitors');
        await click('Open Recent activity');
        expect(host.querySelector('[aria-current="page"]').textContent).toBe('Recent activity');
        expect(host.textContent).not.toContain('[object Object]');
        expect(host.textContent).not.toContain('Opened app');
        await click('Target Visited this week');
        expect(setSelected).toHaveBeenCalledWith({selection: [{
            path: ['Website visitors', 'Recent activity', 'Visited this week'],
            value: '013', label: 'Visited this week', displayPath: 'Website visitors / Recent activity / Visited this week',
        }]});
        await click('User Pools');
        await click('Open App activity');
        expect(host.querySelector('[aria-current="page"]').textContent).toBe('App activity');
        expect(host.textContent).not.toContain('Visited this week');
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});


it('keeps the native selection reset across groups while requiring a selection at the current level', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const rows = [
        {path: ['First group', 'A'], value: 'a'},
        {path: ['Second group', 'B'], value: 'b'},
    ];
    const selection = signal({selection: rows});
    const resetSelection = vi.fn(() => { selection.value = {selection: []}; });
    const context = {
        dataSource: {selectionMode: 'multi'},
        signals: {control: signal({loaded: true}), selection, message: signal([])},
        handlers: {dataSource: {getCollection: () => rows, resetSelection,
            isSelected: ({row}) => selection.peek().selection.some(item => item.value === row?.value)}},
    };
    const button = label => [...host.querySelectorAll('button')]
        .find(item => (item.getAttribute('aria-label') || item.textContent) === label);
    try {
        await act(async () => root.render(<DrawerTreeChoicesContext.Provider value="include">
            <TreeBrowser context={context} config={{pathField: 'path', valueField: 'value'}} isActive/>
        </DrawerTreeChoicesContext.Provider>));
        expect(button('Clear all').disabled).toBe(true);
        await act(async () => button('Open First group').click());
        expect(button('Clear all').disabled).toBe(false);
        await act(async () => button('Clear all').click());
        expect(resetSelection).toHaveBeenCalledTimes(1);
        expect(selection.peek().selection).toEqual([]);
        expect(button('Clear all').disabled).toBe(true);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});
