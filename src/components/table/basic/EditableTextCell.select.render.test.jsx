import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {ForgeThemeProvider} from '../../ThemeBoundary.jsx';
import TableCell from './TableCell.jsx';

// Generic choices are local fixtures. Exercise the actual TableCell event path.
const choices = [{value: 0, label: 'Small'}, {value: 1, label: 'Large'}, {value: 2, label: 'Retired', disabled: true}];
let host, root, change, rowClick, keyDown;
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    change = vi.fn();
    rowClick = vi.fn();
    keyDown = vi.fn();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

function render({id = 3, value = 0, options = choices, disabled = false, locked = false, load,
    mode = 'light', theme = 'design-system-2', componentSystem = 'shared', state = {}} = {}) {
    const context = {handlers: {dataSource: {isSelected: () => false, getUniqueKeyValue: row => row.id}}};
    const row = {id, value, state};
    const col = {id: 'size', name: 'Size', type: 'editableText',
        cellProperties: {type: 'select', disabled}, readOnlyWhen: {source: 'row', field: 'state.locked', equals: true}};
    const handler = execute => ({isDefined: () => true, execute});
    const handlers = {onChange: handler(change), onReadonly: handler(() => locked), onProperties: handler(() => ({options}))};
    if (load) handlers.onClick = handler(load);
    act(() => root.render(<ForgeThemeProvider themeId={theme} mode={mode} componentSystem={componentSystem}>
        <table onKeyDown={keyDown} onClick={rowClick}><tbody><tr><TableCell context={context}
            cell={{value, displayedText: String(value)}} cellSelection={{col, row}}
            columnHandlers={handlers} onRowClick={rowClick}/></tr></tbody></table>
    </ForgeThemeProvider>));
    const field = host.querySelector('select');
    if (options || !load) expect(field).not.toBeNull();
    return field;
}

function choose(field, value) {
    act(() => {
        field.value = String(value);
        field.dispatchEvent(new Event('change', {bubbles: true}));
    });
}

it.each([['design-system-2', 'light', 'shared'], ['brand-one', 'dark', 'shared'], ['brand-two', 'light', 'legacy']])(
    'commits one typed value while preserving native keyboard navigation in %s %s', (theme, mode, componentSystem) => {
        const field = render({theme, mode, componentSystem});
        expect(field.getAttribute('aria-label')).toBe('Size 3');
        expect(field.selectedOptions[0].textContent).toBe('Small');
        field.focus();
        expect(document.activeElement).toBe(field);
        const key = name => field.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true}));
        expect(key('ArrowDown')).toBe(true);
        expect(key('Enter')).toBe(true);
        expect(keyDown).not.toHaveBeenCalled();
        expect(key('Tab')).toBe(true);
        expect(keyDown).toHaveBeenCalledTimes(1);
        field.click();
        choose(field, 1);
        field.blur();
        expect(change).toHaveBeenCalledTimes(1);
        expect(change.mock.calls[0][0]).toMatchObject({row: {id: 3}, col: {id: 'size'}, event: {target: {value: 1}}});
        expect(rowClick).not.toHaveBeenCalled();
        expect(field.value).toBe('0');
    });

it('honors live read-only, disabled and withdrawn choices, including on a recycled row', () => {
    const old = render();
    const current = render({id: 4, value: 1});
    choose(old, 1);
    choose(current, 1);
    choose(current, 2);
    expect(current.options[2].disabled).toBe(true);
    const changed = render({id: 4, value: 1, options: [choices[0]]});
    expect(changed.selectedOptions[0].disabled).toBe(true);
    expect(changed.selectedOptions[0].textContent).toBe('1');
    choose(changed, 2);
    for (const props of [{locked: true}, {disabled: true}, {options: []}]) {
        const disabled = render(props);
        expect(disabled.disabled).toBe(true);
        choose(disabled, 1);
    }
    expect(change).not.toHaveBeenCalled();
    choose(render({id: 4, value: 1}), 0);
    expect(change.mock.calls[0][0]).toMatchObject({row: {id: 4}, event: {target: {value: 0}}});
});

it('keeps deferred choices idle until the declared edit action and obeys live read-only state', () => {
    const load = vi.fn(), state = {locked: false};
    render({load, options: null, locked: true});
    expect(host.querySelector('button')).toBeNull();
    render({load, options: null});
    expect(load).not.toHaveBeenCalled();
    act(() => host.querySelector('button[aria-label="Edit Size 3"]').click());
    expect(load).toHaveBeenCalledTimes(1);
    const field = render({load, state, value: 'a', options: [{value: 'a', label: 'Alpha'}, {value: 'b', label: 'Beta'}]});
    state.locked = true;
    choose(field, 'b');
    expect(change).not.toHaveBeenCalled();
    state.locked = false;
    choose(field, 'b');
    expect(change.mock.calls[0][0].event.target.value).toBe('b');
    expect(rowClick).not.toHaveBeenCalled();
});

it.each([
    [487.25, '487.25', '$487.25'],
    [0, '0', '$0.00'],
    [null, '', '—'],
    ['2027-04-01T06:59:00Z', '2027-03-31', 'Mar 31, 2027'],
])('uses prepared text only for the opted-in display and edits the raw value %s', (value, raw, formatted) => {
    const context = {handlers: {dataSource: {isSelected: () => false}}};
    const row = {id: 7, amount: value};
    const col = {id: 'amount', name: 'Amount', type: 'editableText',
        cellProperties: {commitOnBlur: true, type: typeof value === 'string' ? 'date' : 'text'}};
    const handler = execute => ({isDefined: () => true, execute});
    const draw = (useColumnDisplay, editValue) => {
        const handlers = {
            onValue: handler(() => editValue),
            onProperties: handler(() => ({useColumnDisplay})),
            onChange: handler(change),
        };
        act(() => root.render(<table><tbody><tr>
            <TableCell context={context} cell={{value, displayedText: formatted}} cellSelection={{col, row}}
                columnHandlers={handlers} onRowClick={rowClick}/>
        </tr></tbody></table>));
    };
    draw(true, raw);
    expect(host.querySelector('[data-forge-part="cell-value"]').textContent).toBe(formatted);
    act(() => host.querySelector('button').click());
    const input = host.querySelector('input');
    expect(input.value).toBe(raw);
    act(() => input.blur());
    draw(undefined, 'pending');
    expect(host.querySelector('[data-forge-part="cell-value"]').textContent).toBe('pending');
    expect(change).not.toHaveBeenCalled();
    expect(rowClick).not.toHaveBeenCalled();
});
