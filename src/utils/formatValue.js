import {formatResourceTime} from './resourceTimeFormat.js';
export const isDisplayValuePresent = value => value !== null && value !== undefined
    && !(typeof value === 'string' && value.trim() === '');
const formatUtcWallClock = (date, locale, kind) => {
    const year = date.getUTCFullYear();
    const day = date.getUTCDate();
    const hour24 = date.getUTCHours();
    const minute = date.getUTCMinutes();
    const month = new Intl.DateTimeFormat(locale, {month: 'short', timeZone: 'UTC'}).format(date);

    if (kind === 'wallClockDate') {
        return `${month} ${day}, ${year}`;
    }

    const hour12 = hour24 % 12 || 12;
    const meridiem = hour24 >= 12 ? 'PM' : 'AM';
    if (kind === 'wallClockHour') {
        return `${hour12} ${meridiem}`;
    }
    return `${month} ${day}, ${year} ${hour12}:${String(minute).padStart(2, '0')} ${meridiem}`;
};

export const formatDisplayValue = (value, format, locale = 'en-US', options = {}) => {
    if (options?.timeFormat) return formatResourceTime(value, options.timeFormat);
    if (value == null) return '-';
    if (typeof value === 'string' && value.trim() === '') return '';

    if (format === 'raw' || format === 'plain' || format === 'id' || format === 'text') {
        return String(value);
    }

    if (format === 'code' || format === 'json') {
        if (typeof value === 'string') return value;
        try {
            return JSON.stringify(value, null, 2) ?? String(value);
        } catch (_) {
            return String(value);
        }
    }

    if (format === 'dimensions' && typeof value === 'object' && !Array.isArray(value)) {
        const width = Number(value?.width);
        const height = Number(value?.height);
        return Number.isFinite(width) && Number.isFinite(height) ? `${width}x${height}` : '-';
    }

    if (format === 'date' || format === 'dateTime' || format === 'dateTime24' || format === 'wallClockHour' || format === 'wallClockDate') {
        const date = new Date(value);
        if (!Number.isNaN(date.getTime())) {
            if (format === 'wallClockHour' || format === 'wallClockDate') {
                return formatUtcWallClock(date, locale, format);
            }

            const timeZone = typeof options?.timeZone === 'string' && options.timeZone.trim() !== ''
                ? options.timeZone
                : undefined;
            if (format === 'date') {
                return new Intl.DateTimeFormat(locale, {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric',
                    // A date has calendar-day semantics. Browser-local defaults
                    // must not shift a UTC-encoded SQL date to the preceding day.
                    timeZone: timeZone || 'UTC',
                }).format(date);
            }
            return new Intl.DateTimeFormat(locale, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                ...(format === 'dateTime24' ? {hourCycle: 'h23'} : {}),
                ...(timeZone ? {timeZone} : {}),
            }).format(date);
        }
        return typeof value === 'string' && value.trim() !== '' ? value : '-';
    }

    const numeric = Number(value);
    const isNumeric = Number.isFinite(numeric);

    if (!isNumeric) {
        if (typeof value === 'string' && value.trim() !== '') {
            return value;
        }
        return '-';
    }

    switch (format) {
        case 'currency': {
            const currency = /^[A-Z]{3}$/.test(String(options?.currency || '').toUpperCase())
                ? String(options.currency).toUpperCase()
                : 'USD';
            return new Intl.NumberFormat(locale, {style: 'currency', currency, maximumFractionDigits: 0}).format(numeric);
        }
        case 'currency2': {
            const currency = /^[A-Z]{3}$/.test(String(options?.currency || '').toUpperCase())
                ? String(options.currency).toUpperCase()
                : 'USD';
            return new Intl.NumberFormat(locale, {
                style: 'currency',
                currency,
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
            }).format(numeric);
        }
        case 'compact':
        case 'compactNumber':
            return new Intl.NumberFormat(locale, {notation: 'compact', maximumFractionDigits: 1}).format(numeric);
        case 'percent':
            return `${numeric.toFixed(1)}%`;
        case 'percentFraction':
            return `${(numeric * 100).toFixed(1)}%`;
        case 'percentFraction2':
            return `${(numeric * 100).toFixed(2)}%`;
        case 'number':
            return new Intl.NumberFormat(locale, {
                minimumFractionDigits: 0,
                maximumFractionDigits: 5,
                useGrouping: true,
            }).format(numeric);
        case 'number0':
        case 'number1':
            return new Intl.NumberFormat(locale, {
                minimumFractionDigits: format === 'number1' ? 1 : 0,
                maximumFractionDigits: format === 'number1' ? 1 : 0,
                useGrouping: true,
            }).format(numeric);
        case 'number2':
            return new Intl.NumberFormat(locale, {
                minimumFractionDigits: 0,
                maximumFractionDigits: 2,
                useGrouping: true,
            }).format(numeric);
        case 'number5':
            return new Intl.NumberFormat(locale, {
                minimumFractionDigits: 5,
                maximumFractionDigits: 5,
                useGrouping: true,
            }).format(numeric);
        case 'durationHours':
            return numeric % 24 === 0 ? `${numeric / 24}d` : `${numeric}h`;
        default:
            return new Intl.NumberFormat(locale, {maximumFractionDigits: 2}).format(numeric);
    }
};

export const mapDisplayValue = (value, valueMap) => {
    if (valueMap && typeof valueMap === 'object' && Object.prototype.hasOwnProperty.call(valueMap, String(value))) {
        return valueMap[String(value)];
    }
    return value;
};

export const resolveEmptyDisplayText = (item = {}, fallback = 'No data') => {
    const configured = item?.emptyText ?? item?.properties?.emptyText;
    return configured === undefined || configured === null || String(configured).trim() === ''
        ? fallback
        : String(configured);
};
