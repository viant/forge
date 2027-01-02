const formatUtcDate = (value) => value.toISOString().slice(0, 10);

export function toolbarDateRangePresetField(item, sharedDesignSystem) {
    return (sharedDesignSystem ? item.dataField : undefined) || item.field || item.bind || item.id;
}

const civilDate = (year, month, day) => {
    const date = new Date(0);
    date.setUTCFullYear(year, month, day);
    date.setUTCHours(0, 0, 0, 0);
    return date;
};

export function requireCalendarTimeZone(timeZone) {
    if (typeof timeZone !== 'string' || timeZone.length > 128 || !/^[A-Za-z][A-Za-z0-9_+.-]*(?:\/[A-Za-z0-9_+.-]+)*$/.test(timeZone)) throw new Error('An authorized named calendar timezone is required.');
    try { new Intl.DateTimeFormat('en-US', {timeZone}).format(new Date(0)); }
    catch (_) { throw new Error('The authorized calendar timezone is invalid.'); }
    return timeZone;
}

export function normalizeRelativeDaysRange(range) {
    if (!range || typeof range !== 'object' || Array.isArray(range)
        || Object.keys(range).some(key => !['kind', 'startOffset', 'endOffset', 'anchor'].includes(key))
        || range.kind !== 'relativeDays'
        || range.anchor != null && range.anchor !== 'sourceDate'
        || ![range.startOffset, range.endOffset].every(value => Number.isSafeInteger(value) && value >= -36600 && value <= 0)
        || range.startOffset > range.endOffset) throw new Error('Invalid relative-days preset definition.');
    return {kind: 'relativeDays', startOffset: range.startOffset, endOffset: range.endOffset, ...(range.anchor != null ? {anchor: range.anchor} : {})};
}

export function normalizeLifetimeStart(value, fallback = '2026-01-01') {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return formatUtcDate(value);
    const raw = String(value || '').trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
    return fallback;
}

function calendarDateInTimeZone(now, timeZone = 'UTC', withTime = false) {
    if (timeZone === 'UTC') {
        const calendar = civilDate(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
        if (withTime) calendar.setUTCHours(now.getUTCHours(), now.getUTCMinutes());
        return calendar;
    }
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            ...(withTime ? {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'} : {}),
        }).formatToParts(now);
        const values = Object.fromEntries(parts.map(({type, value}) => [type, value]));
        const date = civilDate(Number(values.year), Number(values.month) - 1, Number(values.day));
        if (withTime) date.setUTCHours(Number(values.hour), Number(values.minute));
        return date;
    } catch (error) {
        if (withTime) throw error;
        return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    }
}

const rollingPeriods = new Set(['week', 'month', 'month_to_date', 'quarter_to_date', 'year_to_date', 'year']);

export function resolveDateRangePreset(value, now = new Date(), lifetimeStart = '2026-01-01', timeZone = 'UTC', range = null, {
    timePrecision, includePartialData = true, lifetimeEnd, minDate, monthToDateFirstBrowserDayUsesLastCompletedHour,
} = {}) {
    if (range) {
        normalizeRelativeDaysRange(range); requireCalendarTimeZone(arguments[3]);
        if (range.anchor === 'sourceDate') throw new Error('A declared source calendar date is required.');
    }
    if (timePrecision !== 'hour' || range) {
        return resolveCivilDateRangePreset(value, calendarDateInTimeZone(now, timeZone), lifetimeStart, range);
    }
    const local = calendarDateInTimeZone(now, timeZone, true);
    const today = civilDate(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
    const period = String(value).toLowerCase();
    const result = resolveCivilDateRangePreset(period, today, lifetimeStart, null);
    if (!result) return null;
    const canExcludeToday = rollingPeriods.has(period);
    const through = {endTime: '23:59', canExcludeToday};
    if (period === 'lifetime' && !lifetimeStart) return {...result, end: '', ...through};
    if (!canExcludeToday && period !== 'today' && period !== 'lifetime') return {...result, ...through};
    const excludeCurrentDay = canExcludeToday && !includePartialData
        && !(monthToDateFirstBrowserDayUsesLastCompletedHour === true && period === 'month_to_date' && now.getDate() === 1);
    // Step across the hour boundary in elapsed time so DST transitions and
    // non-integral UTC offsets keep the correct previous civil hour.
    const cutoff = excludeCurrentDay
        ? new Date(today.getTime() - 60000)
        : calendarDateInTimeZone(new Date(now.getTime() - (local.getUTCMinutes() + 1) * 60000), timeZone, true);
    if (period === 'lifetime') {
        const first = new Date(lifetimeStart);
        const last = lifetimeEnd ? new Date(lifetimeEnd) : now;
        const lower = minDate ? new Date(minDate) : first;
        if (![first, last, lower].every(date => Number.isFinite(date.valueOf()))) {
            return {...result, start: '', end: '', ...through};
        }
        const begin = calendarDateInTimeZone(first < lower ? lower : first, timeZone, true);
        const finish = calendarDateInTimeZone(last, timeZone, true);
        const until = finish < cutoff ? finish : cutoff;
        if (begin > until) return {...result, start: '', end: '', ...through};
        return {...result, start: formatUtcDate(begin), end: formatUtcDate(until), canExcludeToday,
            startTime: begin.toISOString().slice(11, 16), endTime: until.toISOString().slice(11, 16)};
    }
    const end = formatUtcDate(cutoff);
    const start = period === 'week' ? formatUtcDate(new Date(today.getTime() - 7 * 86400000)) : result.start;
    if (start > end && period !== 'today') return {...result, start: '', end: '', canExcludeToday};
    return {...result, start: period === 'today' ? end : start, end, endTime: cutoff.toISOString().slice(11, 16), canExcludeToday};
}

function resolveCivilDateRangePreset(value, today, lifetimeStart, range) {
    const normalized = String(value || '').trim().toLowerCase();
    const addDays = (days) => new Date(today.getTime() + days * 86400000);
    const monthStart = civilDate(today.getUTCFullYear(), today.getUTCMonth(), 1);
    const startOfQuarter = civilDate(today.getUTCFullYear(), Math.floor(today.getUTCMonth() / 3) * 3, 1);
    const monthsAgo = months => civilDate(
        today.getUTCFullYear(),
        today.getUTCMonth() - months,
        Math.min(today.getUTCDate(), civilDate(today.getUTCFullYear(), today.getUTCMonth() - months + 1, 0).getUTCDate()),
    );
    let start;
    let end = today;
    if (range) {
        start = addDays(range.startOffset);
        end = addDays(range.endOffset);
    } else switch (normalized) {
        case 'today': start = today; break;
        case 'yesterday': start = end = addDays(-1); break;
        case 'week': start = addDays(-6); break;
        case 'month': start = monthsAgo(1); break;
        case 'current_month':
            start = monthStart;
            end = civilDate(today.getUTCFullYear(), today.getUTCMonth() + 1, 0);
            break;
        case 'month_to_date': start = monthStart; break;
        case 'last_month':
            start = civilDate(today.getUTCFullYear(), today.getUTCMonth() - 1, 1);
            end = civilDate(today.getUTCFullYear(), today.getUTCMonth(), 0);
            break;
        case 'quarter_to_date': start = startOfQuarter; break;
        case 'year_to_date': start = new Date(Date.UTC(today.getUTCFullYear(), 0, 1)); break;
        case 'year': start = monthsAgo(12); break;
        case 'last_year':
            start = new Date(Date.UTC(today.getUTCFullYear() - 1, 0, 1));
            end = new Date(Date.UTC(today.getUTCFullYear() - 1, 11, 31));
            break;
        case 'lifetime':
            return {start: lifetimeStart, end: formatUtcDate(today), granularity: 'day'};
        default: return null;
    }
    const durationDays = Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
    return {
        start: formatUtcDate(start),
        end: formatUtcDate(end),
        granularity: durationDays <= 2 ? 'hour' : 'day',
    };
}

// Source anchors are civil dates, never timezone-shifted midnight instants.
export function requireCalendarAnchorDate(value) {
    if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) || value.startsWith('0000-')
        || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) throw new Error('Invalid calendar anchor date.');
    return value;
}

// Authored report controls require explicit context; legacy consumers retain
// their clock and timezone defaults.
export function resolveDeclaredDateRangePreset(option, now, timeZone, anchorDate) {
    requireCalendarTimeZone(timeZone);
    if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now.getUTCFullYear() < 1 || now.getUTCFullYear() > 9999) throw new Error('Invalid calendar instant.');
    if (!option?.range && !['yesterday', 'month_to_date', 'last_month'].includes(option?.value)) throw new Error('The date preset must declare its relative-days range.');
    if (option?.range) normalizeRelativeDaysRange(option.range);
    const today = option?.range?.anchor === 'sourceDate' ? new Date(`${requireCalendarAnchorDate(anchorDate)}T00:00:00Z`) : calendarDateInTimeZone(now, timeZone);
    const resolved = resolveCivilDateRangePreset(option?.value, today, undefined, option?.range || null);
    if (!resolved || ![resolved.start, resolved.end].every(value => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) && !value.startsWith('0000-')) || resolved.start > resolved.end) throw new Error('The date preset is unavailable or outside the supported calendar.');
    return resolved;
}

export function resolveDateRangePresetSyncPatch(current = {}, resolved = null, {
    startField = 'customDateStart',
    endField = 'customDateEnd',
    granularityField = 'granularity',
    resolvedEndTimeField,
} = {}) {
    if (!resolved) return null;
    const endTime = resolved.endTime ?? '23:59';
    const cutoffPatch = resolvedEndTimeField && current?.[resolvedEndTimeField] !== endTime
        ? {[resolvedEndTimeField]: endTime} : null;
    if (current?.[startField] === resolved.start && current?.[endField] === resolved.end) return cutoffPatch;
    return {
        [startField]: resolved.start,
        [endField]: resolved.end,
        [granularityField]: resolved.granularity,
        ...cutoffPatch,
    };
}
