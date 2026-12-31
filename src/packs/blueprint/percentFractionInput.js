export function formatPercentFraction2Input(value) {
    return value === '' || value == null || !Number.isFinite(Number(value))
        ? ''
        : (Number(value) * 100).toFixed(2);
}

export function parsePercentFraction2Input(valueAsNumber, valueAsString) {
    return String(valueAsString || '').trim() === '' || !Number.isFinite(valueAsNumber) ? null : valueAsNumber / 100;
}
