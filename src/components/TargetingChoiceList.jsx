import React, {createContext, useId, useLayoutEffect, useRef, useState} from 'react';
import {FormGroup, TextArea} from '@blueprintjs/core';
import {useSignals} from '@preact/signals-react/runtime';
import Button from './Button.jsx';
import EmptyState from './EmptyState.jsx';
import Icon from './Icon.jsx';
import LookupSelectionInput from './lookup/LookupSelectionInput.jsx';
import {evaluatePlainVisibleWhen} from './visibleWhen.js';
import PaginationBar from './table/basic/PaginationBar.jsx';
import './targetingSelection.css';

export const TargetingChoicesContext = createContext(null);
export const TargetingDrawerTitleContext = createContext(null);
export const TargetingDrawerToolbarContext = createContext(null);

export function useTargetingDrawerToolbar(register, actions) {
    const latest = useRef(actions);
    const {clear, include, exclude} = actions || {};
    const canClear = Boolean(clear);
    const canInclude = Boolean(include);
    const canExclude = Boolean(exclude);
    useLayoutEffect(() => { latest.current = actions; }, [actions]);
    useLayoutEffect(() => register?.({
        clear: canClear ? event => latest.current?.clear?.(event) : undefined,
        include: canInclude ? event => latest.current?.include?.(event) : undefined,
        exclude: canExclude ? event => latest.current?.exclude?.(event) : undefined,
    }), [register, canClear, canInclude, canExclude]);
}
const labels = {include: 'Target', exclude: 'Exclude'};

export function nextTargetingMode(allowed, mode) {
    return allowed[mode ? allowed.indexOf(mode) + 1 : 0] ?? null;
}

function TargetingBulkActions({actions}) {
    return <div className="forge-report-targeting-choice-actions" aria-label="Targeting choices">
        <Button variant="ghost" disabled={!actions?.clear} onClick={actions?.clear}>Clear all</Button>
        <Button variant="ghost" disabled={!actions?.include} onClick={actions?.include}>Target all</Button>
        <Button variant="ghost" disabled={!actions?.exclude} onClick={actions?.exclude}>Exclude all</Button>
    </div>;
}

export function TargetingDrawerToolbar({actions, search}) {
    return <div className="forge-report-targeting-toolbar">
        <div className="forge-report-targeting-toolbar-actions">
            <TargetingBulkActions actions={actions}/>
        </div>
        {search && <div className="forge-report-targeting-toolbar-search">{search}</div>}
    </div>;
}

const findChoiceBranch = (rows, id) => rows.find(row => row.id === id && row.branch);

export function resolveTargetingChoicePath(rows, path, findBranch) {
    const levels = [];
    let visible = rows;
    for (const id of path) {
        const branch = findBranch(visible, id);
        if (!branch) break;
        levels.push(branch);
        visible = branch.children;
    }
    return {levels, visible, current: levels.at(-1)};
}

export function useTargetingChoiceNavigation(rows, findBranch = findChoiceBranch, scope) {
    const [location, setLocation] = useState(null);
    const heading = useRef(null);
    const focusOnNavigation = useRef(false);
    const path = location?.scope === scope ? location?.path || [] : [];
    const resolved = resolveTargetingChoicePath(rows, path, findBranch);
    useLayoutEffect(() => {
        if (!focusOnNavigation.current) return;
        heading.current?.focus();
        focusOnNavigation.current = false;
    }, [location]);
    const navigate = next => {
        focusOnNavigation.current = true;
        setLocation({scope, path: next});
    };
    return {...resolved, heading, navigate};
}

export function TargetingChoiceBreadcrumb({title, levels, navigate}) {
    if (!levels.length) return null;
    return <nav className="forge-report-targeting-path" aria-label="Targeting location">
        <Button variant="link" size="compact" onClick={() => navigate([])}>{title}</Button>
        {levels.map((row, index) => <React.Fragment key={row.id}>
            <Icon name="lucide:chevron-right" aria-hidden="true"/>
            {index === levels.length - 1 ? <span aria-current="page">{row.label}</span>
                : <Button variant="link" size="compact" onClick={() => navigate(levels.slice(0, index + 1).map(level => level.id))}>
                    {row.label}
                </Button>}
        </React.Fragment>)}
    </nav>;
}

export default function TargetingChoiceList({choices, rows, expand, pending, error, retry, showBulkActions = true}) {
    useSignals();
    const state = choices.draft.value;
    const busy = choices.busy?.value === true;
    const {levels, visible: branchRows, current, heading, navigate} = useTargetingChoiceNavigation(rows);
    let visible = branchRows;
    if (!current && !choices.entry) visible = [...visible, ...choices.retained(rows)];
    const blocked = busy || pending || current?.loading || current?.error || error;
    const bulkRows = useRef(null);
    const canSelect = row => choices.allowed.some(side => row.allowed?.[side]);
    bulkRows.current = {
        clear: visible.some(canSelect)
            ? visible.filter(row => choices.mode(row, state) && (canSelect(row) || row.clearable)) : [],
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
    useLayoutEffect(() => {
        if (showBulkActions) return registerToolbarActions?.(actions);
    }, [registerToolbarActions, actions, showBulkActions]);
    return <div ref={heading} tabIndex={-1} aria-label={current?.label || 'Targeting values'}>
        <TargetingChoiceBreadcrumb title={choices.title} levels={levels} navigate={navigate}/>
        {showBulkActions && !registerToolbarActions && <TargetingDrawerToolbar actions={actions}/>}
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


export function TargetingChoiceEntry({choices, label, placeholder, description, multiline = false, read}) {
    useSignals();
    const inputId = useId();
    const feedbackId = inputId + '-feedback';
    const [input, setInput] = useState('');
    const [entered, setEntered] = useState([]);
    const [error, setError] = useState('');
    const introduced = useRef(new Map());
    const entryInvalid = multiline ? choices.entryInvalid : null;
    useLayoutEffect(() => () => {
        if (entryInvalid) entryInvalid.value = false;
    }, [entryInvalid]);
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
    const busy = choices.busy?.value === true;
    const changeInput = value => { setInput(value); setError(''); };
    const changePostalInput = value => {
        setInput(value);
        const raw = value.trim();
        const valid = raw ? read(raw) : [];
        const invalid = Boolean(raw && !valid.length);
        if (entryInvalid) entryInvalid.value = invalid;
        setError(invalid ? 'Enter valid postal codes separated by commas.' : '');
        if (invalid) return;

        // Only remove a selection that this field introduced. Saved targeting
        // and explicit edits to those saved rows belong to the drawer draft.
        const currentIds = new Set(valid.map(row => row.id));
        for (const [id, row] of introduced.current) {
            if (currentIds.has(id)) continue;
            choices.change([row], null);
            introduced.current.delete(id);
        }
        const previousIds = new Set(entered.map(row => row.id));
        for (const row of valid) {
            if (previousIds.has(row.id) || choices.mode(row, choices.draft.value)) continue;
            const side = choices.allowed.find(side => row.allowed[side]);
            choices.change([row], side);
            introduced.current.set(row.id, row);
        }
        setEntered(valid);
    };
    return <div className="forge-report-targeting-entry">
        {multiline ? <FormGroup className="forge-report-targeting-text-entry" label={label} labelFor={inputId}
            intent={error ? 'danger' : undefined}
            helperText={(error || description) && <span id={feedbackId} role={error ? 'alert' : undefined}>
                {error || description}
            </span>}>
            <TextArea id={inputId} className="forge-textarea forge-textarea--resizable"
                data-forge-part="input" fill rows={4} placeholder={placeholder} value={input} disabled={busy}
                aria-describedby={error || description ? feedbackId : undefined} aria-invalid={Boolean(error) || undefined}
                onChange={event => changePostalInput(event.currentTarget.value)}/>
        </FormGroup> : <>
            {description && <p>{description}</p>}
            <LookupSelectionInput aria-label={label} placeholder={placeholder} inputValue={input}
                disabled={busy} error={error} onInputChange={changeInput} onInputCommit={add}/>
        </>}
        {(!multiline || rows.length > 0) && <TargetingChoiceList choices={choices} rows={rows} showBulkActions={!multiline}/>}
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
    return <TargetingChoiceEntry choices={choices} multiline label={field?.label || 'Postal codes'} placeholder={field?.properties?.placeholder}
        description={items.find(item => item.id === 'forecastPostalFormat')?.value} read={read}/>;
}
