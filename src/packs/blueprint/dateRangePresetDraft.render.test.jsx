import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {signal, effect} from '@preact/signals-react';
import {useSignals} from '@preact/signals-react/runtime';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {DateRangePresetInput} from './index.jsx';
import {ForgeThemeBoundary, ForgeThemeProvider} from '../../components/ThemeBoundary.jsx';

let host, root;
beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host);
    root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

function fixture(period = 'year', properties = {}, initial = {}, datePresetSession) {
    const form = signal({period, ...initial}), changed = vi.fn();
    function Harness({revision = 0}) {
        useSignals();
        const current = form.value;
        // Hosts can recreate context when a bound value changes. Draft dates
        // must survive this without changing applied datasource parameters.
        const context = {signals: {windowForm: form}, revision, services: {datePresetSession}};
        return <DateRangePresetInput customApplyEnabled {...properties} context={context} value={current.period}
            onChange={value => { const result = changed(value); form.value = {...form.peek(), period: value}; return result; }}
            startField="start" endField="end" granularityField="grain"
            options={[{value: 'year', label: 'Year'}, {value: 'month', label: 'Month'}, {value: 'lifetime', label: 'Lifetime'}, {value: 'custom', label: 'Custom'}]}/>;
    }
    return {form, changed, Harness};
}
const input = label => document.querySelector(`input[aria-label="${label}"]`);
async function date(label, value) {
    await act(async () => {
        const node = input(label);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, value);
        node.dispatchEvent(new Event('input', {bubbles: true}));
        node.dispatchEvent(new Event('change', {bubbles: true}));
    });
}
async function open() { await act(async () => host.querySelector('button').click()); }
const apply = () => [...document.querySelectorAll('button')].find(node => node.textContent === 'Apply dates');

it('stages a preset and its cutoff until Apply and discards the draft when dismissed', async () => {
    vi.useFakeTimers({toFake: ['Date']});
    try {
        vi.setSystemTime(new Date('2027-06-12T16:24:00Z'));
        const write = vi.fn();
        const {form, changed, Harness} = fixture('year', {
            presetApplyEnabled: true, customApplyEnabled: false, timePrecision: 'hour',
            startTimeField: 'beginAt', endTimeField: 'finishAt', resolvedEndTimeField: 'cutoff', sessionPresetKey: 'period',
        }, {beginAt: '10:30', finishAt: '18:30'}, {write});
        await act(async () => root.render(<Harness/>));
        const initial = form.peek();
        const trigger = host.querySelector('button');
        const chooseMonth = () => [...document.querySelectorAll('button')].find(node => node.textContent === 'Month').click();
        const togglePartial = () => document.querySelector('input[type=checkbox]').click();
        await open();
        await act(async () => chooseMonth());
        expect(trigger.textContent).toContain('Year:');
        expect(input('Custom start date').value).toBe('2027-05-12');
        expect(input('Custom end time').value).toBe('15:59');
        await act(async () => togglePartial());
        expect(input('Custom end time').value).toBe('23:59');
        expect(form.peek()).toBe(initial);
        expect(changed).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
        await open();
        expect(trigger.getAttribute('aria-expanded')).toBe('false');
        await open();
        expect(input('Custom start date').value).toBe(initial.start);
        expect(input('Custom end time').value).toBe('15:59');
        expect(document.querySelector('input[type=checkbox]').checked).toBe(true);
        expect(apply().disabled).toBe(true);
        expect(write).not.toHaveBeenCalled();
        await act(async () => chooseMonth());
        await act(async () => togglePartial());
        const observed = [];
        const stop = effect(() => { observed.push(form.value); });
        try {
            await act(async () => apply().click());
            expect(changed).toHaveBeenCalledExactlyOnceWith('month');
            expect(write).toHaveBeenCalledExactlyOnceWith('period', 'month');
            expect(observed).toHaveLength(2);
            expect(observed[1]).toMatchObject({
                period: 'month', start: '2027-05-12', end: '2027-06-11', grain: 'day',
                cutoff: '23:59', includePartialData: false, beginAt: '10:30', finishAt: '18:30',
            });
            expect(trigger.textContent).toContain('Month:');
            expect(trigger.getAttribute('aria-expanded')).toBe('false');
        } finally {
            stop();
        }
    } finally {
        vi.useRealTimers();
    }
});

it('ignores completion from a replaced picker after the next window commits', async () => {
    const session = {write: vi.fn()};
    const options = {presetApplyEnabled: true, sessionPresetKey: 'period'};
    const first = fixture('year', options, {}, session);
    const next = fixture('month', options, {}, session);
    let finish;
    first.changed.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    await act(async () => root.render(<first.Harness/>));
    await open();
    await act(async () => apply().click());
    await act(async () => root.render(<next.Harness/>));
    await open();
    await act(async () => apply().click());
    await act(async () => finish(true));
    expect(session.write).toHaveBeenCalledExactlyOnceWith('period', 'month');
});

it('applies the current preset when the dates have not been edited', async () => {
    const {form, changed, Harness} = fixture('month', {presetApplyEnabled: true, customApplyEnabled: true});
    await act(async () => root.render(<Harness/>));
    await open();
    await act(async () => apply().click());
    expect(form.peek().period).toBe('month');
    expect(changed).toHaveBeenCalledExactlyOnceWith('month');
});

it('keeps overlapping picker drafts independent and applies an edited preset as custom', async () => {
    const write = vi.fn();
    const first = fixture('year', {presetApplyEnabled: true, item: {label: 'First range'}, sessionPresetKey: 'first'}, {}, {write});
    const second = fixture('year', {presetApplyEnabled: true, item: {label: 'Second range'}}, {}, {write});
    await act(async () => root.render(<><first.Harness/><second.Harness/></>));
    const baseline = first.form.peek();
    const [firstTrigger, secondTrigger] = host.querySelectorAll('button');
    const panel = label => document.querySelector(`[aria-label="${label} options"]`);
    const click = async (container, label) => act(async () => {
        [...container.querySelectorAll('button')].find(node => node.textContent === label).click();
    });
    await act(async () => firstTrigger.click());
    await click(panel('First range'), 'Month');
    await act(async () => secondTrigger.click());
    await click(panel('Second range'), 'Month');
    await date('Custom start date', '2026-01-02');
    await click(panel('Second range'), 'Apply dates');
    expect(second.changed).toHaveBeenCalledExactlyOnceWith('month');
    expect(first.form.peek()).toBe(baseline);
    expect(first.changed).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    await click(panel('First range'), 'Apply dates');
    expect(first.changed).toHaveBeenCalledExactlyOnceWith('custom');
    expect(first.form.peek().start).toBe('2026-01-02');
    expect(write).toHaveBeenCalledExactlyOnceWith('first', null);
});

it('keeps the themed listbox open on selection and discards the selection on Escape', async () => {
    const {form, changed, Harness} = fixture('year', {presetApplyEnabled: true});
    await act(async () => root.render(<ForgeThemeProvider themeId="design-system-2" mode="dark">
        <ForgeThemeBoundary windowKey="preset-draft"><Harness/></ForgeThemeBoundary>
    </ForgeThemeProvider>));
    const initial = form.peek();
    const trigger = host.querySelector('button');
    const month = () => [...document.querySelectorAll('[role="option"]')].find(node => node.textContent === 'Month');
    await open();
    await act(async () => month().querySelector('a').click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(month().getAttribute('aria-selected')).toBe('true');
    await act(async () => month().dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', keyCode: 27, bubbles: true})));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(form.peek()).toBe(initial);
    expect(changed).not.toHaveBeenCalled();
    await open();
    expect(month().getAttribute('aria-selected')).toBe('false');
    await act(async () => month().querySelector('a').click());
    await act(async () => apply().click());
    expect(changed).toHaveBeenCalledExactlyOnceWith('month');
});

it('shows the most recent completed hour and refreshes the same period once on a partial-day change', async () => {
    vi.useFakeTimers({toFake: ['Date']});
    try {
        vi.setSystemTime(new Date('2027-06-12T00:24:00Z'));
        const {form, changed, Harness} = fixture('month', {timePrecision: 'hour'});
        await act(async () => root.render(<Harness/>));
        expect(form.peek()).toMatchObject({start: '2027-05-12', end: '2027-06-11'});
        expect(host.querySelector('button').textContent).toContain('May 12, 2027 00:00 – Jun 11, 2027 23:59');
        vi.setSystemTime(new Date('2027-06-12T16:24:00Z'));
        await open();
        const toggle = () => document.querySelector('input[type=checkbox]').click();
        await act(async () => toggle());
        expect(changed).toHaveBeenCalledExactlyOnceWith('month');
        expect(form.peek()).toMatchObject({includePartialData: false, end: '2027-06-11'});
        await act(async () => toggle());
        expect(changed).toHaveBeenCalledTimes(2);
        expect(form.peek()).toMatchObject({includePartialData: true, end: '2027-06-12'});
        expect(host.querySelector('button').textContent).toContain('Jun 12, 2027 15:59');
    } finally {
        vi.useRealTimers();
    }
});

it('opens with the displayed cutoff and updates the draft on partial-day changes', async () => {
    vi.useFakeTimers({toFake: ['Date']});
    try {
        vi.setSystemTime(new Date('2027-01-01T03:25:00Z'));
        const {form, changed, Harness} = fixture('month', {
            timePrecision: 'hour', startTimeField: 'beginAt', endTimeField: 'finishAt',
        });
        await act(async () => root.render(<Harness/>));
        expect(host.querySelector('button').textContent).toContain('Jan 1, 2027 02:59');
        await open();
        expect(input('Custom end time').value).toBe('02:59');
        expect(changed).not.toHaveBeenCalled();
        const toggle = () => document.querySelector('input[type=checkbox]').click();
        await act(async () => toggle());
        expect(input('Custom end time').value).toBe('23:59');
        expect(form.peek().end).toBe('2026-12-31');
        await act(async () => toggle());
        expect(input('Custom end time').value).toBe('02:59');
        expect(changed).toHaveBeenCalledTimes(2);
        await act(async () => apply().click());
        expect(form.peek()).toMatchObject({period: 'custom', end: '2027-01-01', finishAt: '02:59'});
        expect(changed).toHaveBeenCalledTimes(3);
    } finally {
        vi.useRealTimers();
    }
});

it('binds the displayed cutoff before each change and keeps Custom times independent', async () => {
    vi.useFakeTimers({toFake: ['Date']});
    try {
        vi.setSystemTime(new Date('2027-03-14T08:24:00Z'));
        const {form, changed, Harness} = fixture('month', {
            timePrecision: 'hour', timeZone: 'America/Los_Angeles',
            resolvedEndTimeField: 'cutoff', startTimeField: 'beginAt', endTimeField: 'finishAt',
        }, {beginAt: '10:30', finishAt: '18:30'});
        const committed = [];
        changed.mockImplementation(period => committed.push({...form.peek(), period}));
        await act(async () => root.render(<Harness/>));
        expect(form.peek()).toMatchObject({end: '2027-03-13', cutoff: '23:59'});
        expect(changed).not.toHaveBeenCalled();
        vi.setSystemTime(new Date('2027-03-14T10:25:00Z'));
        await open();
        await act(async () => [...document.querySelectorAll('button')].find(node => node.textContent === 'Year').click());
        await open();
        const toggle = () => document.querySelector('input[type=checkbox]').click();
        await act(async () => toggle());
        await act(async () => toggle());
        expect(committed).toMatchObject([
            {period: 'year', end: '2027-03-14', cutoff: '01:59', beginAt: '10:30', finishAt: '18:30'},
            {period: 'year', end: '2027-03-13', cutoff: '23:59', includePartialData: false},
            {period: 'year', end: '2027-03-14', cutoff: '01:59', includePartialData: true},
        ]);
        expect(host.querySelector('button').textContent).toContain('Mar 14, 2027 01:59');
        await date('Custom end time', '09:30');
        expect(form.peek()).toMatchObject({cutoff: '01:59', finishAt: '18:30'});
        await act(async () => apply().click());
        expect(committed).toHaveLength(4);
        expect(committed[3]).toMatchObject({period: 'custom', end: '2027-03-14', cutoff: '', finishAt: '09:30'});
    } finally {
        vi.useRealTimers();
    }
});

it('does not invent a date for an unbounded lifetime', async () => {
    const {form, Harness} = fixture('lifetime', {timePrecision: 'hour', lifetimeStart: ''});
    await act(async () => root.render(<Harness/>));
    expect(host.querySelector('button').textContent.trim()).toBe('Lifetime');
    expect(form.peek().start).toBeFalsy();
    await open();
    expect(document.querySelector('input[type=checkbox]').disabled).toBe(true);
});

it('applies both civil times once, blocks inverted times, and preserves them on reopen', async () => {
    const {form, changed, Harness} = fixture('month', {
        timePrecision: 'hour', startTimeField: 'beginAt', endTimeField: 'finishAt',
    });
    await act(async () => root.render(<Harness/>));
    const prior = {...form.peek()};
    await open();
    await date('Custom start date', '2026-01-07');
    await date('Custom end date', '2026-01-07');
    await date('Custom start time', '11:30');
    await date('Custom end time', '09:00');
    expect(apply().disabled).toBe(true);
    expect(form.peek()).toEqual(prior);
    await date('Custom end time', '13:45');
    await act(async () => apply().click());
    expect(changed).toHaveBeenCalledExactlyOnceWith('custom');
    expect(form.peek()).toMatchObject({beginAt:'11:30', finishAt:'13:45', grain:'hour'});
    expect(host.querySelector('button').textContent).toContain('Jan 7, 2026 11:30 – Jan 7, 2026 13:45');
    await open();
    expect(input('Custom start time').value).toBe('11:30');
    expect(input('Custom end time').value).toBe('13:45');
});

it('keeps custom dates local across context changes and applies one coherent range', async () => {
    const {form, changed, Harness} = fixture();
    await act(async () => root.render(<Harness/>));
    const baseline = {...form.peek()};
    const ranges = [];
    const stop = effect(() => { const value = form.value; ranges.push([value.period, value.start, value.end, value.grain]); });
    await open();
    await date('Custom start date', '2026-01-02');
    await date('Custom end date', '2026-01-03');
    await act(async () => root.render(<Harness revision={1}/>));
    expect(input('Custom start date').value).toBe('2026-01-02');
    expect(input('Custom end date').value).toBe('2026-01-03');
    expect(form.peek()).toEqual(baseline);
    expect(changed).not.toHaveBeenCalled();
    expect(ranges).toHaveLength(1);
    await act(async () => apply().click());
    expect(form.peek()).toMatchObject({period: 'custom', start: '2026-01-02', end: '2026-01-03', grain: 'hour'});
    expect(changed).toHaveBeenCalledExactlyOnceWith('custom');
    expect(ranges).toHaveLength(2);
    stop();
});

it('rejects an inverted draft without committing datasource date parameters', async () => {
    const {form, changed, Harness} = fixture();
    await act(async () => root.render(<Harness/>));
    const baseline = {...form.peek()};
    await open();
    await date('Custom start date', '2026-01-04');
    await date('Custom end date', '2026-01-03');
    expect(apply().disabled).toBe(true);
    await act(async () => apply().click());
    expect(form.peek()).toEqual(baseline);
    expect(changed).not.toHaveBeenCalled();
});
