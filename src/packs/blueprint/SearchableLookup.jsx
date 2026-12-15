import React, {useEffect, useState} from 'react';
import {useSignals} from '@preact/signals-react/runtime';
import SearchableDropdown from '../../components/SearchableDropdown.jsx';
import NativeControlTarget from '../../runtime/NativeControlTarget.jsx';
import {applyLookupSelection, lookupWindowScopeKey, normalizeLookupOutputs, resolveLookupValue, searchLookupRows} from '../../utils/lookup.js';
import {resolveSelector} from '../../utils/selector.js';

const SEARCH_DELAY_MS = 180;

export default function SearchableLookup({
    value = '', item, context, adapter, onChange, readOnly, disabled, fill, intent, ...input
}) {
    useSignals();
    const [query, setQuery] = useState('');
    const [result, setResult] = useState(null);
    const unavailable = readOnly || disabled;
    const term = query.trim();
    const source = item.lookup;
    const hasSearchBinding = Boolean(source.dataSource && source.queryInput && item.optionValueField && item.optionLabelField);
    const scopeKey = lookupWindowScopeKey(item, context, true);
    const current = result?.term === term && result.source === source && result.context === context
        && result.scopeKey === scopeKey ? result : null;

    useEffect(() => {
        if (unavailable || !term || !hasSearchBinding) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const rows = await searchLookupRows({item, context, query: term, signal: controller.signal});
                if (!controller.signal.aborted) setResult({source, context, term, scopeKey, rows});
            } catch {
                if (!controller.signal.aborted) setResult({source, context, term, scopeKey, error: true});
            }
        }, SEARCH_DELAY_MS);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [unavailable, term, hasSearchBinding, source, item, context, scopeKey]);

    const options = (current?.rows || []).flatMap(record => {
        const optionValue = resolveSelector(record, item.optionValueField);
        const label = resolveSelector(record, item.optionLabelField);
        return (typeof optionValue === 'string' && optionValue.trim() || typeof optionValue === 'number' && Number.isFinite(optionValue))
            && typeof label === 'string' && label.trim() ? [{value: optionValue, label, record}] : [];
    });
    const idOutput = normalizeLookupOutputs(source.outputs || []).find(output =>
        output.to === ':form' && (output.location || output.selector || output.name) === item.optionValueField);
    const form = context?.handlers?.dataSource?.getFormData?.() || context?.signals?.form?.peek?.();
    const selectedId = idOutput ? resolveSelector(form, idOutput.name || idOutput.target || idOutput.location) : value;
    const committed = value === '' || value == null ? null : {value: selectedId, label: String(value)};
    const selectRecord = (record, strict = false) => applyLookupSelection({item, context, adapter,
        outputs: source.outputs, record, strict});
    const emptyText = !hasSearchBinding || current?.error ? 'Could not load options'
        : !current ? 'Searching…' : 'No matching options';

    return <NativeControlTarget context={context} item={item} value={value} readOnly={readOnly} disabled={disabled}
        validate={next => typeof next === 'string' ? null : 'lookup input must be a string'}
        actions={{setValue: async ({value: next}) => {
            const requestScope = lookupWindowScopeKey(item, context);
            const record = await resolveLookupValue({item, context, value: next});
            if (requestScope !== lookupWindowScopeKey(item, context)) throw new Error('Lookup scope changed before selection.');
            if (!record) throw new Error('No matching lookup record.');
            return await selectRecord(record, true);
        }}}>
        <SearchableDropdown variant="input" label={item.label} items={options} selectedOption={committed}
            value={selectedId} disabled={unavailable} query={query} onQueryChange={next => {
                setQuery(next);
                if (next.trim() !== term) setResult(null);
            }}
            statusText={emptyText}
            inputProps={{...input, readOnly, intent}}
            onChange={option => {
                if (!unavailable && current && options.includes(option)
                    && scopeKey === lookupWindowScopeKey(item, context)) void selectRecord(option.record);
            }}/>
    </NativeControlTarget>;
}
