import React, {useCallback, useEffect, useRef, useState} from 'react';
import Button from '../Button.jsx';
import LookupPickerDialog from '../lookup/LookupPickerDialog.jsx';
import {resolveSelector} from '../../utils/selector.js';
import SelectControl from '../SelectControl.jsx';
import {useForgeTheme, usesSharedDesignSystem} from '../ThemeBoundary.jsx';
import ArrayFields from '../primitives/ArrayFields.jsx';
import {typographyProps} from '../Typography.jsx';
import {getWidget, listWidgets} from '../../runtime/widgetRegistry.js';
import './ReportFilterBar.css';
import NativeControlTarget from '../../runtime/NativeControlTarget.jsx';
import {validateWidgetControlValue} from '../../core/ui/controlActions.js';

function FilterControl({context,controlId,type='text',value,options,disabled=false,required=false,change,click,children}) {
    const props={value,options,required};
    return <NativeControlTarget context={context} controlId={controlId} item={{id:controlId,type,scope:'windowForm',dataField:controlId}} value={value} options={options} disabled={disabled} constraints={{required}}
        validate={next=>validateWidgetControlValue(next,{item:{type},props})} actions={{...(change?{setValue:({value})=>change(value)}:{}),...(click?{click}: {})}}>{children}</NativeControlTarget>;
}

function ReportLookup({control, values, onChange, loadLookupRows, context, busy}) {
    const {id, label, lookup, required} = control;
    const value = values[id];
    const [open, setOpen] = useState(false);
    const [selection, setSelection] = useState(null);
    const [resolution, setResolution] = useState('');
    const inputs = Object.fromEntries((lookup.inputs || []).map(input =>
        [input.name, values[input.location || input.name]]));
    const inputKey = JSON.stringify(inputs);
    const load = useCallback(async (input, query, signal) => {
        const response = await loadLookupRows(lookup.dataSource, {...JSON.parse(inputKey), [input]: query}, {signal});
        if (!Array.isArray(response?.data)) throw new Error('The list could not be loaded.');
        const rows = response.data.map(row => ({
            value: resolveSelector(row, lookup.valueField),
            label: resolveSelector(row, lookup.display),
        })).filter(row => ['number', 'string'].includes(typeof row.value) && typeof row.label === 'string' && row.label.trim());
        return {rows, totalCount: response.dataInfo?.recordCount ?? rows.length};
    }, [loadLookupRows, lookup, inputKey]);
    const search = useCallback(({query, signal}) => load(lookup.queryInput, query, signal), [load, lookup.queryInput]);
    const selected = selection?.key === inputKey && selection.value === value ? selection : null;
    useEffect(() => {
        if (selected || value == null || value === '' || !lookup.resolveInput) return;
        const controller = new AbortController();
        setResolution('loading');
        load(lookup.resolveInput, String(value), controller.signal).then(({rows}) => {
            if (controller.signal.aborted) return;
            const match = rows.find(row => row.value === value);
            if (match) setSelection({...match, key: inputKey});
            setResolution(match ? '' : 'unavailable');
        }).catch(() => { if (!controller.signal.aborted) setResolution('unavailable'); });
        return () => controller.abort();
    }, [value, selected, lookup.resolveInput, load, inputKey]);
    return <fieldset className="forge-report-filter-choice">
        <legend>{label}{required ? ' (required)' : ''}</legend>
        <FilterControl context={context} controlId={id} type="button" value={value} required={required} disabled={busy} click={() => setOpen(true)}>
            <Button type="button" disabled={busy} aria-label={`Choose ${label}`} onClick={() => setOpen(true)}>
                {selected?.label || (value != null && value !== '' && resolution === 'loading' ? 'Loading selection…' : `Choose ${label.toLowerCase()}`)}
            </Button>
        </FilterControl>
        {value != null && value !== '' && <Button type="button" variant="ghost" disabled={busy} aria-label={`Clear ${label}`}
            onClick={() => { setSelection(null); setResolution(''); onChange(id, undefined); }}>Clear</Button>}
        {!selected && value != null && resolution === 'unavailable' && <span role="status">Choose again to confirm the selection.</span>}
        <LookupPickerDialog isOpen={open} title={`Choose ${label.toLowerCase()}`} searchPlaceholder={`Search ${label.toLowerCase()}`}
            disabled={busy} loadRows={search} onCancel={() => setOpen(false)} onSelect={row => {
                setSelection({...row, key: inputKey});
                setResolution('');
                onChange(id, row.value);
                setOpen(false);
            }}/>
    </fieldset>;
}

function Choice({control, values, onChange, loadChoices, scopeKey, onChoices, context, busy}) {
    const [open, setOpen] = useState(false), [query, setQuery] = useState('');
    const [state, setState] = useState({}), [retry, setRetry] = useState(0);
    const inputs = Object.fromEntries(Object.entries(control.inputs || {}).map(([name, alias]) => [name, values[alias]]));
    const key = JSON.stringify([scopeKey, control.id, control.dataSourceId, inputs]);
    const callbacks = useRef({loadChoices, onChoices}); callbacks.current = {loadChoices, onChoices};
    const current = state.key === key ? state : {};
    const selected = Array.isArray(values[control.id]) ? values[control.id] : values[control.id] == null ? [] : [values[control.id]];
    const emptyPolicy = control.emptySelection === 'none';
    const explicitNone = emptyPolicy && Object.hasOwn(values, control.id)
        && Array.isArray(values[control.id]) && values[control.id].length === 0;
    useEffect(() => {
        if ((!open && !control.refreshSelected) || current.choices) return;
        const controller = new AbortController();
        setState({key, loading: true});
        Promise.resolve().then(() => {
            if (typeof callbacks.current.loadChoices !== 'function') throw new Error('Choice provider is unavailable.');
            return callbacks.current.loadChoices(control.dataSourceId, inputs, {signal: controller.signal});
        }).then(result => {
            if (controller.signal.aborted) return;
            const choices = Array.isArray(result) ? result : result?.choices;
            if (!Array.isArray(choices)) throw new Error('Choice provider returned an invalid response.');
            const valid = choices.filter(choice => choice && ['string', 'number', 'boolean'].includes(typeof choice.value) && typeof choice.label === 'string');
            setState({key, choices: valid, omitted: result?.omitted || 0});
            callbacks.current.onChoices?.(control.id, valid, key);
        }).catch(error => { if (!controller.signal.aborted) setState({key, error: error.message || 'Choices could not be loaded.'}); });
        return () => controller.abort();
    }, [key, open, retry, control.refreshSelected]);
    const choices = current.choices || [];
    return <FilterControl context={context} controlId={control.id} type="multiSelect" value={selected} options={choices} required={control.required} disabled={busy||current.loading} click={()=>setOpen(value=>!value)} change={current.choices?value=>onChange(control.id,value):undefined}><fieldset className="forge-report-filter-choice">
        <legend>{control.label}{control.required ? ' (required)' : ''}</legend>
        <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
            <summary aria-label={control.label}>{current.loading ? 'Loading choices…' : current.error ? 'Choices unavailable' : selected.length ? `${selected.length} selected` : explicitNone ? '(None)' : emptyPolicy && !control.required && values[control.id] == null ? '(All)' : `Choose ${control.label.toLowerCase()}`}</summary>
            <div className="forge-report-filter-choice-panel">
                {current.error && <><span role="alert">{current.error}</span><Button onClick={() => setRetry(value => value + 1)}>Retry choices</Button></>}
                {current.choices && <>
                    {current.omitted > 0 && <span role="status">{current.omitted} {current.omitted === 1 ? 'entry has' : 'entries have'} no selectable ID and {current.omitted === 1 ? 'is' : 'are'} omitted.</span>}
                    <label>Find {control.label}<input type="search" value={query} onChange={event => setQuery(event.target.value)}/></label>
                    <div role="group" aria-label={control.label} className="forge-report-filter-choice-list">
                        {choices.filter(choice => choice.label.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(choice =>
                            <label key={JSON.stringify(choice.value)}><input type={control.multiple === false ? 'radio' : 'checkbox'} name={control.id}
                                checked={selected.includes(choice.value)} onChange={event => onChange(control.id, event.target.checked
                                    ? control.multiple === false ? [choice.value] : [...selected.filter(value => value !== choice.value), choice.value]
                                    : selected.filter(value => value !== choice.value))}/>{choice.label}</label>)}
                        {!choices.filter(choice => choice.label.toLocaleLowerCase().includes(query.toLocaleLowerCase())).length && <span>No matching {control.label.toLowerCase()}</span>}
                    </div>
                </>}
                <Button variant="ghost" size="compact" onClick={() => onChange(control.id, [])}>Clear {control.label}</Button>
            </div>
        </details>
    </fieldset></FilterControl>;
}

const calendarTimeZones = ['UTC', ...new Set(typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['America/Los_Angeles','America/New_York','Europe/London','Asia/Tokyo'])];

function DatePresets({control, values, context, busy, onDatePreset, onDateRange, onDateDraft, onDateTimeZone}) {
    if (!control.datePresets) return null;
    if (!listWidgets().includes('dateRangePreset') || typeof onDatePreset !== 'function' || typeof onDateRange !== 'function') {
        return <span role="status">Date presets are unavailable in this host. Enter dates manually.</span>;
    }
    const Preset = getWidget('dateRangePreset');
    return <>
        <Preset context={context} item={{id: `report-filter:date-range:${control.id}`, label: control.label, scope: 'windowForm'}}
            disabled={busy} value={control.presetValue || 'custom'}
            range={{start: values[control.start], end: values[control.end]}} options={control.datePresets.options}
            onPresetRequest={option => onDatePreset(control.id, option.value)}
            onRangeChange={range => onDateRange(control.id, range)} onDraftChange={() => onDateDraft?.(control.id)}
            presetPending={control.presetPending === true} customApplyEnabled/>
        {onDateTimeZone && <label>Timezone<select aria-label={`${control.label || 'Date range'} timezone`} value={control.timeZone || 'UTC'} disabled={busy}
            onChange={event => onDateTimeZone(control.id,event.target.value)}>
            {[...new Set([control.timeZone || 'UTC',...calendarTimeZones])].map(zone=><option key={zone} value={zone}>{zone}</option>)}
        </select></label>}
        {control.presetError && <span role="alert">{control.presetError} Enter dates manually or retry the preset.</span>}
        {control.presetError && <Button type="button" variant="ghost" onClick={() => onDatePreset(control.id, control.presetRequestedValue || control.datePresets.default)}>Retry date preset</Button>}
    </>;
}

// Hosts normalize published metadata into controls and own authenticated choice
// transport. This component never constructs resource URIs or permission grants.
export default function ReportFilterBar({controls = [], values = {}, onChange, onApply, onReset, loadChoices, loadLookupRows,
    scopeKey = '', context, onChoices, onDatePreset, onDateRange, onDateDraft, onDateTimeZone, busy = false, applyDisabled = false, error = '', placement = 'top', className = ''}) {
    const themed = usesSharedDesignSystem(useForgeTheme());
    const DateField = getWidget('date');
    if (!controls.length) return null;
    const apply=()=>{if(!busy&&!applyDisabled)onApply?.();};
    return <form className={`forge-report-filter-bar ${className}`.trim()} data-filter-placement={['left','rail-left'].includes(placement)?'left':['right','rail-right'].includes(placement)?'right':'top'} aria-label="Report filters"
        onSubmit={event => {event.preventDefault(); apply();}} {...typographyProps('body')}>
        {controls.map(control => {
            if (control.kind === 'lookup') return <ReportLookup key={JSON.stringify([scopeKey,control.id])} {...{control,values,onChange,loadLookupRows,context,busy}}/>;
            if (control.kind === 'choice') return <Choice key={control.id} {...{control, values, onChange, loadChoices, scopeKey, onChoices, context, busy}}/>;
            if (control.kind === 'dateRange') return <fieldset key={control.id} className="forge-report-filter-date-range"><legend>{control.label}</legend>
                <DatePresets {...{control, values, context, busy, onDatePreset, onDateRange, onDateDraft, onDateTimeZone}}/>
                <div className="forge-report-filter-date-fields">{[['from', control.start], ['to', control.end]].map(([edge, alias]) => <label key={alias}>{edge === 'from' ? 'From' : 'To'}
                    <FilterControl context={context} controlId={alias} type="date" value={values[alias] ?? ''} required={control.required} disabled={busy} change={value=>onChange(alias,value)}>{themed ? <DateField valueMode="civil" dateFnsFormat="MM/dd/yyyy" fill aria-label={`${control.label} ${edge}`} required={control.required} aria-required={control.required || undefined} disabled={busy} value={values[alias] ?? ''} onChange={value => onChange(alias, value)}/> : <input type="date" aria-label={`${control.label} ${edge}`} required={control.required} aria-required={control.required || undefined} value={values[alias] ?? ''} onChange={event => onChange(alias, event.target.value)}/>}</FilterControl></label>)}</div>
                {control.datePresetError && <span role="alert">{control.datePresetError} Enter dates manually.</span>}
            </fieldset>;
            if (control.kind === 'boolean') return <FilterControl key={control.id} context={context} controlId={control.id} type="checkbox" value={values[control.id]===true} disabled={busy} change={value=>onChange(control.id,value)}><label><input aria-label={control.label} type="checkbox" checked={values[control.id] === true}
                onChange={event => onChange(control.id,event.target.checked)}/>{control.label}</label></FilterControl>;
            if (control.kind === 'select') return <FilterControl key={control.id} context={context} controlId={control.id} type="select" value={values[control.id]} options={control.choices} disabled={busy} required={control.required} change={value=>onChange(control.id,value)}><label>{control.label}
                <SelectControl aria-label={control.label} value={String((control.choices || []).findIndex(choice => choice.value === values[control.id]))}
                    onChange={event => onChange(control.id, control.choices[Number(event.target.value)].value)}>
                    <option value="-1" disabled>Choose a value</option>
                    {(control.choices || []).map((choice, index) => <option key={index} value={index}>{choice.label}</option>)}
                </SelectControl></label></FilterControl>;
            if (control.kind === 'list') return <FilterControl key={control.id} context={context} controlId={control.id} type="chipList" value={values[control.id]||[]} disabled={busy} change={value=>onChange(control.id,value)}><fieldset className="forge-report-filter-list"><legend>{control.label}{control.required ? ' (required)' : ''}</legend>
                <ArrayFields item={{id:`report-${control.id}`}} value={(Array.isArray(values[control.id]) ? values[control.id] : []).map(value=>({value}))}
                    onChange={rows=>onChange(control.id,rows.map(row=>row.value))} fields={[{field:'value',label:control.label,type:'text'}]} newRow={{value:''}}
                    addLabel={`Add ${control.label}`} removeLabel={`Remove ${control.label}`} rowLabel={`${control.label} row`}/></fieldset></FilterControl>;
            return <FilterControl key={control.id} context={context} controlId={control.id} type={control.kind==='number'?'number':'text'} value={values[control.id]??''} disabled={busy} required={control.required} change={value=>onChange(control.id,value)}><label>{control.label}{control.required ? ' (required)' : ''}
                <input aria-label={control.label} type={control.kind === 'number' ? 'number' : 'text'} required={control.required} value={values[control.id] ?? ''}
                    onChange={event => onChange(control.id, control.kind === 'number' && event.target.value !== '' ? Number(event.target.value) : event.target.value)}/></label></FilterControl>;
        })}
        <div className="forge-report-filter-actions"><FilterControl context={context} controlId="report-filter:apply" type="button" disabled={busy||applyDisabled} click={apply}><Button type="submit" variant="primary" disabled={busy || applyDisabled}>Apply filters</Button></FilterControl>
            <FilterControl context={context} controlId="report-filter:reset" type="button" disabled={busy} click={onReset}><Button variant="secondary" disabled={busy} onClick={onReset}>Reset filters</Button></FilterControl></div>
        {error && <span role="alert">{error}</span>}
    </form>;
}
