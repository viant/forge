import assert from 'node:assert/strict';
import {normalizeLifetimeStart, resolveDateRangePreset, resolveDateRangePresetSyncPatch} from './dateRangePreset.js';

const afterMidnightUtc = new Date('2026-09-04T03:15:00.000Z');

const completed = (value, instant, zone, options = {}, first = '') =>
    resolveDateRangePreset(value, new Date(instant), first, zone, null, {timePrecision: 'hour', ...options});
assert.deepEqual(completed('month', '2027-06-12T00:59Z', 'UTC'),
    {start:'2027-05-12',end:'2027-06-11',endTime:'23:59',canExcludeToday:true,granularity:'day'});
assert.equal(completed('week', '2027-06-12T03:10Z', 'UTC').start, '2027-06-05');
assert.equal(completed('today', '2027-06-12T00:59Z', 'UTC').start, '2027-06-11');
assert.equal(completed('month_to_date', '2027-06-01T00:59Z', 'UTC').start, '');
assert.equal(completed('week', '2027-06-12T03:10Z', 'UTC', {includePartialData:false}).end, '2027-06-11');
assert.equal(completed('month', '2027-03-14T10:25Z', 'America/Los_Angeles').endTime, '01:59');
assert.equal(completed('month', '2027-11-07T09:25Z', 'America/Los_Angeles').endTime, '01:59');
assert.equal(completed('month', '2027-06-12T18:50Z', 'Asia/Kathmandu').endTime, '23:59');

const browserTimeZone = process.env.TZ;
try {
    process.env.TZ = 'UTC';
    const rollover = {includePartialData: false, monthToDateFirstBrowserDayUsesLastCompletedHour: true};
    const dayOne = '2027-01-01T04:50Z';
    assert.equal(completed('month_to_date', dayOne, 'Asia/Kolkata', {includePartialData: false}).start, '');
    assert.deepEqual(completed('month_to_date', dayOne, 'Asia/Kolkata', rollover), {
        start:'2027-01-01', end:'2027-01-01', endTime:'09:59', canExcludeToday:true, granularity:'hour',
    });
    assert.deepEqual(completed('month_to_date', '2027-01-01T20:30Z', 'Asia/Kolkata', rollover), {
        start:'2027-01-01', end:'2027-01-02', endTime:'01:59', canExcludeToday:true, granularity:'hour',
    });
    assert.equal(completed('month_to_date', '2027-01-01T00:24Z', 'UTC', rollover).start, '');
    for (const [preset, instant] of [['month_to_date', '2027-01-03T04:50Z'], ['week', dayOne]]) {
        assert.deepEqual(completed(preset, instant, 'Asia/Kolkata', rollover),
            completed(preset, instant, 'Asia/Kolkata', {includePartialData: false}));
    }
} finally {
    if (browserTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = browserTimeZone;
}

assert.deepEqual(completed('lifetime', '2027-06-12T14:50Z', 'UTC',
    {minDate:'2021-01-01',lifetimeEnd:'2026-04-03T15:30Z'}, '2015-01-01T04:05Z'),
    {start:'2021-01-01',startTime:'00:00',end:'2026-04-03',endTime:'15:30',canExcludeToday:false,granularity:'day'});
assert.equal(completed('lifetime', '2027-06-12T14:50Z', 'UTC',
    {lifetimeEnd:'2027-07-03T15:00Z'}, '2025-03-01').endTime, '13:59');
assert.equal(completed('lifetime', '2027-06-12T14:50Z', 'UTC',
    {lifetimeEnd:'bad-value'}, '2025-03-01').start, '');

const leapEvening = new Date('2028-03-01T02:00:00Z');
assert.deepEqual(resolveDateRangePreset('year', leapEvening, undefined, 'America/Los_Angeles'),
    {start:'2027-02-28',end:'2028-02-29',granularity:'day'});
assert.deepEqual(resolveDateRangePreset('year', leapEvening, undefined, 'UTC'),
    {start:'2027-03-01',end:'2028-03-01',granularity:'day'});
assert.deepEqual(resolveDateRangePreset('year', new Date('2029-02-28T12:00:00Z'), undefined, 'UTC'),
    {start:'2028-02-28',end:'2029-02-28',granularity:'day'});

assert.deepEqual(resolveDateRangePreset('current_month', afterMidnightUtc, '2025-07-09', 'America/Los_Angeles'),
    {start:'2026-09-01',end:'2026-09-30',granularity:'day'});
assert.deepEqual(resolveDateRangePreset('current_month', new Date('2028-02-15T12:00:00Z'), '2025-07-09', 'UTC'),
    {start:'2028-02-01',end:'2028-02-29',granularity:'day'});

assert.deepEqual(
    resolveDateRangePreset('month', afterMidnightUtc, '2025-07-09', 'America/Los_Angeles'),
    {start: '2026-08-03', end: '2026-09-03', granularity: 'day'},
    'campaign-local dates must not roll forward merely because UTC crossed midnight',
);

assert.deepEqual(
    resolveDateRangePreset('month', afterMidnightUtc, '2025-07-09', 'UTC'),
    {start: '2026-08-04', end: '2026-09-04', granularity: 'day'},
    'UTC remains available for UTC-scoped resources',
);

assert.deepEqual(
    resolveDateRangePreset('lifetime', afterMidnightUtc, '2025-07-09', 'America/Los_Angeles'),
    {start: '2025-07-09', end: '2026-09-03', granularity: 'day'},
);

assert.equal(normalizeLifetimeStart('2025-07-09T07:00:00Z'), '2025-07-09');
assert.equal(normalizeLifetimeStart('', '2024-01-01'), '2024-01-01');

assert.equal(resolveDateRangePresetSyncPatch(
    {customDateStart: '2026-09-02', customDateEnd: '2026-09-08', granularity: 'hour'},
    {start: '2026-09-02', end: '2026-09-08', granularity: 'day'},
), null, 'manual granularity must survive when the selected preset dates are already synchronized');

assert.deepEqual(resolveDateRangePresetSyncPatch(
    {customDateStart: '2026-08-08', customDateEnd: '2026-09-08', granularity: 'hour'},
    {start: '2026-09-02', end: '2026-09-08', granularity: 'day'},
), {customDateStart: '2026-09-02', customDateEnd: '2026-09-08', granularity: 'day'}, 'a new preset must still initialize dates and its derived granularity');

assert.deepEqual(resolveDateRangePresetSyncPatch(
    {customDateStart: '2026-09-02', customDateEnd: '2026-09-08', granularity: 'hour', cutoff: '08:59'},
    {start: '2026-09-02', end: '2026-09-08', granularity: 'day', endTime: '09:59'},
    {resolvedEndTimeField: 'cutoff'},
), {cutoff: '09:59'}, 'a cutoff-only update preserves manual granularity');

console.log('dateRangePreset ✓ resolves presets in the resource timezone');
