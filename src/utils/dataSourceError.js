import {isDatasetScopedDenial, isWindowBindingRequired} from '../components/dataSourceAuthorization.js';

export const windowBindingRequiredMessage = 'The window connection is no longer current. Try again to reconnect.';

export function normalizeDataSourceError(error) {
    if (!error) {
        return null;
    }
    if (error.__forgeDataSourceError === true) {
        const display = String(error.displayMessage || error.message || 'Unable to load data. Please retry.').trim() || 'Unable to load data. Please retry.';
        const datasetDenial = isDatasetScopedDenial(error);
        return {
            ...error,
            isUnauthorized: datasetDenial ? false : error.isUnauthorized,
            displayMessage: datasetDenial
                ? 'This data source denied the request. Adjust the filters or retry.'
                : resolveDisplayMessage(Number(error.status) || undefined, String(error.message || display), error),
        };
    }
    const status = Number.isFinite(Number(error?.status)) ? Number(error.status) : undefined;
    const statusText = String(error?.statusText || '').trim() || undefined;
    const message = resolveErrorMessage(error, status, statusText);
    const displayMessage = isDatasetScopedDenial(error)
        ? 'This data source denied the request. Adjust the filters or retry.'
        : resolveDisplayMessage(status, message, error);
    return {
        __forgeDataSourceError: true,
        status,
        statusText,
        code: typeof error?.code === 'string' ? error.code : undefined,
        scope: typeof error?.scope === 'string' ? error.scope : undefined,
        isUnauthorized: isDatasetScopedDenial(error) ? false : Boolean(error?.isUnauthorized) || status === 401 || status === 403,
        message,
        displayMessage,
        raw: error,
        toString() {
            return displayMessage;
        },
    };
}

export function formatDataSourceError(error) {
    const normalized = normalizeDataSourceError(error);
    if (!normalized) {
        return '';
    }
    return normalized.displayMessage;
}

function resolveErrorMessage(error, status, statusText) {
    const explicit = String(error?.message || '').trim();
    if (explicit) {
        return explicit;
    }
    if (typeof error === 'string' && error.trim()) {
        return error.trim();
    }
    if (status && statusText) {
        return `Request failed: ${status} ${statusText}`;
    }
    if (status) {
        return `Request failed: ${status}`;
    }
    const text = String(error || '').trim();
    return !text || text === '[object Object]' ? 'Unable to load data. Please retry.' : text;
}

function resolveDisplayMessage(status, message, error) {
    const code = error?.code;
    if (isWindowBindingRequired(error)) return windowBindingRequiredMessage;
    if (status === 401) {
        return 'Authentication required. Please sign in to continue.';
    }
    if (status === 403) {
        return 'Access denied. You do not have permission to load this data.';
    }
    // Host transports can reject with the browser's own JSON parser message.
    // That message may contain the beginning of a private response.
    if (code === 'invalid_response' || /^\s*</.test(message)
        || /(?:is not valid JSON|unexpected end of JSON input|JSON\.parse:)/i.test(message)) {
        return 'The data provider returned an invalid response.';
    }
    if (code === 'business_validation') {
        return message;
    }
    if (status === 408 || status === 504 || /(?:timed?\s*out|timeout)/i.test(message)) {
        return 'The request timed out. Retry in a moment.';
    }
    const validationMessage = extractValidationMessage(message);
    if (validationMessage) {
        return validationMessage;
    }
    if (status === 422 || /\b422\b[\s\S]*\{/.test(message)) {
        return 'Some request parameters are invalid. Check the filters and retry.';
    }
    if ((status && status >= 500) || /(?:internal server error|parameter\s+"?(?:auth|sysconfig)"?|seed\s+"?[a-z0-9_]+"?\s*:)/i.test(message)) {
        return 'This data is temporarily unavailable. Retry in a moment.';
    }
    return message;
}

function extractValidationMessage(message) {
    const match = String(message || '').match(/(\{[\s\S]*\})\s*$/);
    if (!match) {
        return '';
    }
    try {
        const payload = JSON.parse(match[1]);
        const violations = Array.isArray(payload?.violations) ? payload.violations : [];
        const messages = [...new Set(violations
            .map((violation) => String(violation?.Message || violation?.message || '').trim())
            .filter(Boolean))];
        return messages.join(' ');
    } catch (_) {
        return '';
    }
}

export function isTransientReadError(error) {
    if (!error || error.isUnauthorized || [401, 403].includes(Number(error.status))) return false;
    return [500, 502, 503, 504].includes(Number(error.status))
        || (error.status == null && error.name === 'TypeError');
}
