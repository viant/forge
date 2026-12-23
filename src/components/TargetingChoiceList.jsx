import React, {createContext, useLayoutEffect, useRef, useState} from 'react';
import {useSignals} from '@preact/signals-react/runtime';
import Button from './Button.jsx';
import EmptyState from './EmptyState.jsx';
import Icon from './Icon.jsx';
import StatusChip from './StatusChip.jsx';
import LookupSelectionInput from './lookup/LookupSelectionInput.jsx';
import {evaluatePlainVisibleWhen} from './visibleWhen.js';
import PaginationBar from './table/basic/PaginationBar.jsx';

export const TargetingChoicesContext = createContext(null);
const labels = {include: 'Target', exclude: 'Exclude'};

export function nextTargetingMode(allowed, mode) {
    return allowed[mode ? allowed.indexOf(mode) + 1 : 0] ?? null;
}

export function TargetingBulkActions({actions}) {
    return <div className="forge-report-targeting-choice-actions" aria-label="Targeting choices">
        <Button variant="ghost" disabled={!actions?.clear} onClick={actions?.clear}>Clear all</Button>
        <Button variant="ghost" disabled={!actions?.include} onClick={actions?.include}>Target all</Button>
        <Button variant="ghost" disabled={!actions?.exclude} onClick={actions?.exclude}>Exclude all</Button>
    </div>;
}

export default function TargetingChoiceList({choices, rows, expand, pending, error, retry}) {
    useSignals();
    const state = choices.draft.value;
    const busy = choices.busy?.value === true;
    const [path, setPath] = useState([]);
    const heading = useRef(null);
    const levels = [];
    let visible = rows;
    for (const id of path) {
        const branch = visible.find(row => row.id === id && row.branch);
        if (!branch) break;
        levels.push(branch);
        visible = branch.children;
    }
    const navigate = next => {
        setPath(next);
        heading.current?.focus();
    };
    const current = levels.at(-1);
    if (!current && !choices.entry) visible = [...visible, ...choices.retained(rows)];
    const blocked = busy || pending || current?.loading || current?.error || error;
    const bulkRows = useRef(null);
    bulkRows.current = {
        clear: visible.filter(row => choices.mode(row, state)),
        include: choices.allowed.includes('include') ? visible.filter(row => row.allowed?.include) : [],
        exclude: choices.allowed.includes('exclude') ? visible.filter(row => row.allowed?.exclude) : [],
    };
    const canClear = !blocked && bulkRows.current.clear.length > 0;
    const canInclude = !blocked && bulkRows.current.include.length > 0 &&
        (!choices.single.include || bulkRows.current.include.length === 1);
    const canExclude = !blocked && bulkRows.current.exclude.length > 0 &&
        (!choices.single.exclude || bulkRows.current.exclude.length === 1);
    const {change, registerToolbarActions} = choices;
    const actions = React.useMemo(() => ({
        clear: canClear ? () => change(bulkRows.current.clear, null) : undefined,
        include: canInclude ? () => change(bulkRows.current.include, 'include') : undefined,
        exclude: canExclude ? () => change(bulkRows.current.exclude, 'exclude') : undefined,
    }), [change, canClear, canInclude, canExclude]);
    useLayoutEffect(() => registerToolbarActions?.(actions), [registerToolbarActions, actions]);
    return <div ref={heading} tabIndex={-1} aria-label="Targeting values">
        {!!levels.length && <nav className="forge-report-targeting-path" aria-label="Targeting location">
            <Button variant="link" size="compact" onClick={() => navigate([])}>{choices.title}</Button>
            {levels.map((row, index) => <React.Fragment key={row.id}>
                <Icon name="lucide:chevron-right" aria-hidden="true"/>
                {index === levels.length - 1 ? <span aria-current="page">{row.label}</span>
                    : <Button variant="link" size="compact" onClick={() => navigate(path.slice(0, index + 1))}>{row.label}</Button>}
            </React.Fragment>)}
        </nav>}
        {!registerToolbarActions && <TargetingBulkActions actions={actions}/>}
        {current?.loading || pending ? <p role="status">Loading targeting values…</p>
            : (current?.error || error) ? <div role="alert">{current?.error || error}
                <Button variant="link" onClick={() => current && expand ? expand(current) : retry?.()}>Retry</Button>
            </div> : visible.length ? <ul className="forge-report-targeting-choices" aria-label="Targeting results">
                {visible.map(row => {
                    const mode = choices.mode(row, state);
                    const allowed = choices.allowed.filter(side => row.allowed?.[side]);
                    const next = nextTargetingMode(allowed, mode);
                    return <li key={row.id}>
                        {(allowed.length > 0 || (row.clearable && mode)) && <button type="button" role="checkbox"
                            className="forge-report-targeting-cycle" data-selection={mode || undefined}
                            disabled={busy}
                            aria-label={(labels[next] || 'Clear') + ' ' + row.label}
                            aria-checked={mode === 'exclude' ? 'mixed' : mode === 'include'}
                            aria-description={mode === 'include' ? 'Targeted' : mode === 'exclude' ? 'Excluded' : undefined}
                            onClick={() => choices.change([row], next)}>
                            <span className="forge-report-targeting-indicator">
                                {mode && <Icon name={mode === 'include' ? 'lucide:check' : 'lucide:x'} size={16} aria-hidden="true"/>}
                            </span>
                            {!row.branch && <span>{row.label}</span>}
                        </button>}
                        {!row.branch && !allowed.length && !(row.clearable && mode) && <span>{row.label}</span>}
                        {row.branch && <Button variant="link" className="forge-report-targeting-branch"
                            disabled={busy} aria-label={'Open ' + row.label} onClick={() => {
                                expand?.(row);
                                navigate([...levels.map(item => item.id), row.id]);
                            }}>{row.label}<Icon name="lucide:chevron-right" aria-hidden="true"/></Button>}
                        {mode && <StatusChip tone={mode === 'include' ? 'info' : 'danger'}>{mode === 'include' ? 'Targeted' : 'Excluded'}</StatusChip>}
                    </li>;
                })}
            </ul> : <EmptyState icon="lucide:search" title={choices.entry ? 'No values added' : 'No matching values'}/>}
    </div>;
}


export function TargetingChoiceTable({context, choices}) {
    useSignals();
    const control = context.signals.control.value || {};
    const collection = context.signals.collection.value || [];
    const stage = useRef(null);
    stage.current = rows => {
        if (control.loading || control.stale || control.error) throw new Error('The targeting values are not ready.');
        const selection = rows.map(row => row.selection);
        context.handlers.dataSource.setSelected(context.dataSource.selectionMode === 'multi'
            ? {selection} : {selected: selection[0], rowIndex: rows[0]?.rowIndex});
    };
    useLayoutEffect(() => choices.registerStage(rows => stage.current(rows)), [choices]);
    const rows = collection.flatMap((record, rowIndex) => {
        const choice = choices.describe(record);
        return choice ? [{
            id: String(choice.value), label: choice.label, selection: record, rowIndex,
            allowed: Object.fromEntries(choices.allowed.map(side => [side, !control.loading && !control.stale && !control.error])),
        }] : [];
    });
    return <>
        <TargetingChoiceList choices={choices} rows={rows} pending={control.loading && !control.error}
            error={control.error && 'Could not load targeting values.'}
            retry={() => context.handlers.dataSource.fetchCollection({})}/>
        {context.dataSource.paging?.enabled && <PaginationBar context={context}/>}
    </>;
}


export function TargetingChoiceEntry({choices, label, placeholder, description, read}) {
    useSignals();
    const [input, setInput] = useState('');
    const [entered, setEntered] = useState([]);
    const [error, setError] = useState('');
    const add = raw => {
        const valid = read(raw);
        if (!valid.length) {
            setError('Enter a valid targeting value.');
            return;
        }
        const next = new Map(entered.map(row => [row.id, row]));
        for (const row of valid) {
            if (!choices.mode(row, choices.draft.value)) {
                const side = choices.allowed.find(side => row.allowed[side]);
                choices.change([row], side);
            }
            next.set(row.id, row);
        }
        setEntered([...next.values()]);
        setInput('');
        setError('');
    };
    const saved = choices.initialValues.flatMap(value => read(String(value)));
    const rowsById = new Map([...saved, ...entered].map(row => [row.id, row]));
    const rows = [...rowsById.values(), ...choices.retained([...rowsById.values()])];
    return <div className="forge-report-targeting-entry">
        {description && <p>{description}</p>}
        <LookupSelectionInput aria-label={label} placeholder={placeholder} inputValue={input}
            disabled={choices.busy?.value === true} error={error}
            onInputChange={value => { setInput(value); setError(''); }} onInputCommit={add}/>
        <TargetingChoiceList choices={choices} rows={rows}/>
    </div>;
}

export function TargetingChoicePostal({choices, context, dialog}) {
    const items = dialog.content?.items || [];
    const field = items.find(item => item.dataField === 'codes');
    const action = dialog.actions?.find(item => item.intent === 'primary');
    const source = context.handlers.dataSource;
    const stage = useRef(null);
    stage.current = (rows, side, seed) => source.setEditedFormData({
        values: {...source.getFormData(), ...seed, codes: rows.map(row => row.id).join(', ')},
    });
    useLayoutEffect(() => choices.registerStage((rows, side, seed) => stage.current(rows, side, seed)), [choices]);
    const read = raw => {
        const allowed = Object.fromEntries(choices.allowed.map(side => {
            const form = {...source.getFormData(), ...choices.seeds[side], codes: raw};
            const validation = {...context, handlers: {...context.handlers,
                dataSource: {...source, peekFormData: () => form}}};
            return [side, Boolean(action && !evaluatePlainVisibleWhen(action.disabledWhen, validation))];
        }));
        if (!Object.values(allowed).some(Boolean)) return [];
        return [...new Set(raw.toUpperCase().split(/\s*,\s*/).map(value => value.trim()))]
            .map(id => ({id, label: id, allowed, selection: {value: id, label: id}}));
    };
    return <TargetingChoiceEntry choices={choices} label={field?.label || 'Postal codes'} placeholder={field?.properties?.placeholder}
        description={items.find(item => item.id === 'forecastPostalFormat')?.value} read={read}/>;
}
