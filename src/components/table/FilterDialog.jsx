import {TextInput} from '../../packs/blueprint/index.jsx';
import FieldLabel from '../FieldLabel.jsx';
import Dialog from '../Dialog.jsx';
import ListPageDrawer, {ListPageDrawerBody, ListPageDrawerFooter, ListPageDrawerSearch, ListPageDrawerTitle} from './ListPageDrawer.jsx';

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {computed} from '@preact/signals-react';
import {useSignals} from '@preact/signals-react/runtime';
import {evaluatePlainVisibleWhen, trackVisibleWhen} from '../visibleWhen.js';
import './FilterDialog.css';
import Button from '../Button.jsx';
import SelectControl from '../SelectControl.jsx';
import {typographyProps} from '../Typography.jsx';
import Icon from '../Icon.jsx';
import SoftSkeleton, {SoftBlock} from '../SoftSkeleton.jsx';
import {useForgeTheme, usesSharedDesignSystem} from '../ThemeBoundary.jsx';
import {Checkbox, DialogBody, DialogFooter, Menu, MenuItem, ResizeSensor, Tooltip} from "@blueprintjs/core";
import {normalizeSubmittedFilterValue} from './filterValue.js';
import {resolveSelectorParts} from '../../utils/selector.js';

// Reuse the table's overflow measurement and Blueprint's resize/tooltip owners.
// The full label remains the native checkbox's accessible name.
function TruncatedDrawerChoice({label, ...props}) {
    const text = useRef(null);
    const [overflowing, setOverflowing] = useState(false);
    const measure = useCallback(() => {
        const node = text.current;
        setOverflowing(!!node && node.scrollWidth > node.clientWidth);
    }, []);
    useEffect(measure, [measure, label]);
    return <Tooltip content={label} disabled={!overflowing} minimal position="bottom-left" targetTagName="div" className="forge-drawer-choice-tooltip" popoverClassName="forge-drawer-choice-hint">
        <Checkbox {...props} labelElement={<ResizeSensor targetRef={text} onResize={measure}>
            <span ref={text} className="forge-drawer-choice-label">{label}</span>
        </ResizeSensor>}/>
    </Tooltip>;
}

const hasMultipleFilterOptions = field => Array.isArray(field?.options)
    && (String(field.type || '').endsWith('[]') || field.operator === 'in');

const usesLiveOptions = field => field.optionsDataSourceRef && !field.options?.length;

const comparisonLabels = new Map([
    ['equal', 'Equals'], ['lte', 'Less than or equal to'], ['gte', 'Greater than or equal to'],
]);
const hasValue = value => value != null && value !== '' && (!Array.isArray(value) || value.length > 0);

// Only combine explicitly related inputs. Keep independently applied bounds
// editable when restoring a filter from an older or more expressive view.
function comparisonIndex(template, filter) {
    const groups = new Map();
    const byId = new Map();
    for (const field of template) {
        if (!field.field || !field.optionLabel || !comparisonLabels.has(field.operator)
            || field.optionsDataSourceRef || field.options?.length) continue;
        if (!groups.has(field.field)) groups.set(field.field, []);
        groups.get(field.field).push(field);
    }
    for (const members of groups.values()) {
        if (members.length < 2 || members.some(field => field.optionLabel !== members[0].optionLabel)
            || new Set(members.map(field => field.operator)).size !== members.length
            || members.filter(field => hasValue(filter[field.id])).length > 1) continue;
        const ordered = Array.from(comparisonLabels.keys(), operator => members.find(field => field.operator === operator)).filter(Boolean);
        for (const field of members) byId.set(field.id, ordered);
    }
    return byId;
}

// A source can publish one collection for several fields. Each selector pair
// owns its projection for this mounted drawer and the current collection only.
function mappedChoices(context, field) {
    const values = (field.optionValueField?.trim() || 'value').split('.');
    const labels = (field.optionLabelField?.trim() || 'label').split('.');
    return computed(() => {
        const rows = context?.Context?.(field.optionsDataSourceRef)?.signals?.collection?.value;
        const byValue = new Map();
        for (const row of Array.isArray(rows) ? rows : []) {
            const value = resolveSelectorParts(row, values, true, true);
            if (value == null) continue;
            const text = resolveSelectorParts(row, labels, true, true);
            const label = String(text == null || text === '' ? value : text);
            byValue.set(String(value), {value, label});
        }
        return {byValue, options: Array.from(byValue.values()).sort((a, b) => a.label.localeCompare(b.label))};
    });
}

const FilterDialog = ({
                          isOpen,
                          onClose,
                          filterSets = [],
                          filter = {},
                          clearAppliedCount,
                          queryDisabled = false,
                          onApplyFilters,
                          context,
                          presentation = 'dialog',
                      }) => {
    useSignals();
    const sharedDesignSystem = usesSharedDesignSystem(useForgeTheme());
    const visible = item => {
        if (isOpen) {
            trackVisibleWhen(item?.visibleWhen, context);
            trackVisibleWhen(item?.hiddenWhen, context);
        }
        return (!item?.visibleWhen || evaluatePlainVisibleWhen(item.visibleWhen, context))
            && (!item?.hiddenWhen || !evaluatePlainVisibleWhen(item.hiddenWhen, context));
    };
    const visibleSets = filterSets.filter(visible);
    const [selectedSet, setSelectedSet] = useState({});
    const [filterValues, setFilterValues] = useState({});
    const [fieldId,setFieldId] = useState(null);
    const [query,setQuery] = useState('');
    const optionSearch = useRef(null);
    const requestedOptions = useRef(new Set());
    const drawerLabelId = useId();

    const activeSet = visibleSets.find(set => set.name === selectedSet.name) || visibleSets[0] || {};
    const drawer = presentation === 'drawer';
    const mappings = React.useMemo(() => {
        const fields = new Map();
        if (isOpen && drawer) for (const field of activeSet.template || []) {
            if (usesLiveOptions(field) && (field.optionValueField || field.optionLabelField)) {
                fields.set(field.id, mappedChoices(context, field));
            }
        }
        return fields;
    }, [isOpen, drawer, activeSet.template, context]);
    const optionSources = new Map();
    const liveFields = new Set();
    const visibleTemplate = (activeSet.template || []).filter(visible).map(field => {
        const ref = field.optionsDataSourceRef;
        const live = drawer && usesLiveOptions(field);
        if (isOpen && drawer && ref && (live || sharedDesignSystem) && !optionSources.has(ref)) {
            optionSources.set(ref, context?.Context?.(ref));
        }
        if (live) {
            liveFields.add(field.id);
            const mapped = mappings.get(field.id);
            if (mapped) return {...field, options: field.id === fieldId ? mapped.value.options : []};
            const rows = optionSources.get(ref)?.signals?.collection?.value;
            // The same source owns both the prepared Option rows and their load state.
            return {...field, options: Array.isArray(rows) ? rows : []};
        }
        return Array.isArray(field.options) ? {...field, options: field.options.filter(visible)} : field;
    });

    const activeField = visibleTemplate.find(item => item.id === fieldId);
    const comparisons = React.useMemo(() => isOpen && drawer && activeSet.mode === 'operatorSelector'
        ? comparisonIndex(activeSet.template || [], filter) : null, [isOpen, drawer, activeSet, filter]);
    // Intersect with live visibility after each role, form or metric change.
    const visibleIds = comparisons && new Set(visibleTemplate.map(field => field.id));
    const operatorsFor = field => comparisons?.get(field?.id)?.filter(member => visibleIds.has(member.id));
    const operators = operatorsFor(activeField);
    const activeLabel = operators?.length > 1 ? activeField.optionLabel : activeField?.label;
    const menuItems = drawer && !activeField && isOpen ? visibleTemplate.flatMap(field => {
        const group = operatorsFor(field);
        if (!group || group.length < 2) return [field];
        if (field.id !== group[0].id) return [];
        const selected = group.find(member => hasValue(filterValues[member.id])) || field;
        return [{...selected, label: field.optionLabel}];
    }) : [];
    const chooseComparison = event => {
        const id = event.target.value;
        if (id === fieldId || !operators?.some(member => member.id === id)) return;
        setFilterValues(previous => ({...previous, [fieldId]: '', [id]: previous[fieldId]}));
        setFieldId(id);
    };

    useEffect(() => {
        requestedOptions.current.clear();
        if (isOpen && visibleSets.length > 0) {
            setFieldId(null);
            setQuery('');
            const defSet = visibleSets.find((fs) => fs.default) || visibleSets[0];
            setSelectedSet(defSet);
            setFilterValues(
                defSet?.template?.reduce((acc, tpl) => {
                    acc[tpl.id] = filter[tpl.id] ?? (tpl.type === 'boolean' ? false : "");
                    return acc;
                }, {}) || {}
            );
        }
        // Initialize once per open transition. Depending on filterSets here resets
        // in-progress edits because metadata arrays are commonly recreated per render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    const handleInputChange = (id, value) => {
        setFilterValues((prevValues) => ({
            ...prevValues,
            [id]: value,
        }));
    };

    const handleApplyFilters = () => {
        if (staleSelection) return;
        const appliedFilter = {};
        const filterMode = context?.dataSource?.filterMode
            || context?.metadata?.dataSource?.[context?.identity?.dataSourceRef]?.filterMode
            || '';
        for (const field of visibleTemplate) {
            const value = filterValues[field.id];
            if (value === '' || value === undefined || Array.isArray(value)&&value.length===0) continue;
            if (!mappings.has(field.id) && Array.isArray(field.options) &&
                !(Array.isArray(value) ? value : [value]).every(candidate =>
                    field.options.some(option => String(option.value) === String(candidate)))) continue;
            appliedFilter[field.id] = normalizeSubmittedFilterValue(field, value, filterMode, {textInput: !Array.isArray(field.options)});
        }
        onApplyFilters({...activeSet, filter: appliedFilter});
        onClose();
    };

    const clearApplied = drawer && clearAppliedCount !== undefined;
    const handleClearFilters = () => {
        onApplyFilters({ ...activeSet, filter: {}, ...(clearApplied ? {reset:true} : {}) });
        onClose();
    };

    const Frame = drawer ? ListPageDrawer : Dialog;
    const Body = drawer ? ListPageDrawerBody : DialogBody;
    const Footer = drawer ? ListPageDrawerFooter : DialogFooter;
    const sourcePending = source => {
        const control = source?.signals?.control?.value || {};
        return !!source && (control.loading === true || source.signals?.input?.value?.fetch === true
            || control.loaded !== true && !control.error);
    };
    const optionSource = optionSources.get(activeField?.optionsDataSourceRef);
    const optionControl = optionSource?.signals?.control?.value || {};
    const optionsPending = sourcePending(optionSource);
    const hasKnownOptions = !!activeField?.options?.length && !mappings.has(activeField?.id);
    // Back navigation keeps the same native requests and draft. It must not
    // bypass the source readiness check on the drawer's shared Apply action.
    const optionsUnavailable = visibleTemplate.some(field => {
        const draft = filterValues[field.id];
        const live = liveFields.has(field.id);
        if (live && field.id !== fieldId && (draft === '' || draft == null || Array.isArray(draft) && !draft.length)) {
            return false;
        }
        const source = optionSources.get(field.optionsDataSourceRef);
        return sourcePending(source) || !!source?.signals?.control?.value?.error && (live || !field.options?.length);
    });
    // Never turn a superseded selection into a wider query. Keep the draft
    // until its owner explicitly clears the affected field.
    const staleSelection = !optionsUnavailable && visibleTemplate.find(field => {
        const draft = filterValues[field.id];
        if (!mappings.has(field.id) || draft == null || draft === '' || (Array.isArray(draft) && !draft.length)) return false;
        const {byValue} = mappings.get(field.id).value;
        return !(Array.isArray(draft) ? draft : [draft]).every(value => byValue.has(String(value)));
    });
    const retryOptions = async event => {
        if (!optionSource || optionSource.handlers.dataSource.peekLoading()) return;
        // Keep focus on an existing, stable control before the retry action is
        // replaced by pending content. Native Drawer still owns the focus trap.
        if (event?.currentTarget === document.activeElement) optionSearch.current?.focus();
        try {
            await optionSource.handlers.dataSource.fetchCollection({result:'records',invocationId:crypto.randomUUID(),cache:{bypassCache:true}});
        } catch (error) {
            if (error?.name === 'AbortError' || error?.code === 'request_superseded') return;
            context.handlers?.notifications?.show?.('Filter options could not be loaded. Please try again.', {
                intent:'danger',key:`filter-options:${activeField.optionsDataSourceRef}`,ttlMs:4000,
            });
        }
    };
    const openField = field => {
        const ref = field.optionsDataSourceRef;
        if (liveFields.has(field.id) && !requestedOptions.current.has(ref)) {
            requestedOptions.current.add(ref);
            const source = optionSources.get(ref);
            const control = source?.signals?.control?.peek?.() ?? source?.signals?.control?.value;
            const input = source?.signals?.input?.peek?.() ?? source?.signals?.input?.value;
            if (!control?.loading && !input?.fetch && !control?.error) {
                // Refresh once per drawer, then reuse its datasource for Back and search.
                source?.handlers?.dataSource?.fetchCollection?.({sharedRead: true})?.catch?.(() => {});
            }
        }
        setFieldId(field.id);
        setQuery('');
    };
    const changed=visibleTemplate.some(field=>JSON.stringify(filterValues[field.id]??(field.type==='boolean'?false:''))!==JSON.stringify(filter[field.id]??(field.type==='boolean'?false:'')));
    const hasAppliedFilters=Object.values(filter).some(value=>value!==''&&value!=null&&String(value)!=='');
    const renderFieldControl=field=>{
        const controlId=`forge-filter-${field.id}`;
        if (optionSource && optionsPending && !hasKnownOptions) return <div role="status" aria-live="polite" aria-label="Loading filter options">
            <span className="bp6-visually-hidden">Loading filter options…</span>
            <div className="forge-filter-options-skeleton" aria-hidden="true">{Array.from({length:6},(_,index)=><div className="forge-filter-options-skeleton__row" key={index}>
                <SoftBlock height="var(--forge-spacing-5)" className="forge-filter-options-skeleton__check"/>
                <SoftSkeleton lines={1} height="var(--forge-spacing-4)" className="forge-filter-options-skeleton__label"/>
            </div>)}</div>
        </div>;
        if (optionSource && optionControl.error && (liveFields.has(field.id) || !hasKnownOptions)) return <Button variant="ghost" icon="lucide:refresh-cw" aria-label="Retry filter options" onClick={retryOptions}>Try again</Button>;
        if(field.type==='boolean')return <Checkbox id={controlId} label={field.label} checked={filterValues[field.id]===true} onChange={event=>handleInputChange(field.id,event.target.checked)}/>;
        if(Array.isArray(field.options)) {
            if(drawer&&hasMultipleFilterOptions(field)) {
                const Choice = sharedDesignSystem ? TruncatedDrawerChoice : Checkbox;
                const selected=Array.isArray(filterValues[field.id])?filterValues[field.id]:filterValues[field.id]?[filterValues[field.id]]:[];
                const options=field.options.filter(option=>String(option.label??option.value).toLowerCase().includes(query.toLowerCase()));
                const showSelectAll = field.suppressSelectAll !== true;
                const all = showSelectAll && options.length > 0 && options.every(option => selected.includes(option.value));
                return <div className="forge-drawer-choice-list" role="group" aria-labelledby={drawerLabelId}>
                    {showSelectAll && <div className="forge-drawer-option">
                        <Choice label="Select all" checked={all} indeterminate={!all && options.some(option => selected.includes(option.value))}
                            onChange={() => handleInputChange(field.id, all
                                ? selected.filter(value => !options.some(option => option.value === value))
                                : [...new Set([...selected, ...options.map(option => option.value)])])}/>
                    </div>}
                    {options.map(({value, label}) => <div className="forge-drawer-option" key={String(value)}>
                        <Choice label={label ?? String(value)} checked={selected.includes(value)}
                            onChange={() => handleInputChange(field.id, selected.includes(value)
                                ? selected.filter(previous => previous !== value)
                                : [...selected, value])}/>
                    </div>)}
                </div>;
            }
            return <SelectControl data-forge-part="input" id={controlId} {...typographyProps('body')} value={filterValues[field.id]??''} onChange={event=>handleInputChange(field.id,event.target.value)}><option value="">All</option>{field.options.map(option=><option key={String(option.value)} value={option.value}>{option.label??option.value}</option>)}</SelectControl>;
        }
        return <TextInput id={controlId} data-forge-part="input" {...typographyProps('body')} placeholder={field.operator} value={filterValues[field.id]??''} onChange={value=>handleInputChange(field.id,value)}/>;
    };
    return (
        <Frame
            isOpen={isOpen}
            onClose={onClose}
            title={drawer ? activeField ? <ListPageDrawerTitle title={activeLabel} backLabel="Back to filters"
                onBack={()=>{setFieldId(null);setQuery('');}}/> : 'Filter View' : 'Filter'}
            {...(drawer && activeField ? {accessibleTitle:activeLabel} : {})}
            className={drawer ? 'forge-filter-dialog' : 'forge-filter-dialog forge-foundation-overlay'}
        >
            <Body>
                {visibleSets.length > 1 && (
                    <>
                        <h5>Available Filter Sets</h5>
                        <div className="forge-filter-dialog__sets">
                            {visibleSets.map((fs) => (
                                <Button
                                    key={fs.name}
                                    variant={fs.name === activeSet.name ? "primary" : "ghost"}
                                    onClick={() => {
                                        setSelectedSet(fs);
                                        setFilterValues(
                                            fs.template?.reduce((acc, tpl) => {
                                                acc[tpl.id] = tpl.type === 'boolean' ? false : "";
                                                return acc;
                                            }, {}) || {}
                                        );
                                    }}
                                >{fs.name}</Button>
                            ))}
                        </div>
                    </>
                )}

                {drawer ? <>
                    {(!activeField||Array.isArray(activeField.options))&&<ListPageDrawerSearch inputRef={optionSearch}
                        label={activeField ? 'Search filter options' : 'Search filters'} value={query} onChange={setQuery}/>}
                    {!activeField && clearAppliedCount > 0 && <Button variant="ghost" disabled={queryDisabled}
                        onClick={handleClearFilters}>Clear Applied Filters ({clearAppliedCount})</Button>}
                    <div className="forge-drawer-scroll">
                        {activeField ? <div className="forge-filter-dialog__fields" aria-busy={optionSource ? optionsPending : undefined}>
                            {operators?.length > 1 && <>
                                <FieldLabel htmlFor={`${drawerLabelId}-operator`}>Operator</FieldLabel>
                                <SelectControl id={`${drawerLabelId}-operator`} aria-label="Operator"
                                    value={fieldId} onChange={chooseComparison}>
                                    {operators.map(field => <option key={field.id} value={field.id}>
                                        {comparisonLabels.get(field.operator)}
                                    </option>)}
                                </SelectControl>
                            </>}
                            <FieldLabel id={drawerLabelId} htmlFor={hasMultipleFilterOptions(activeField) ? undefined : `forge-filter-${activeField.id}`}>
                                {Array.isArray(activeField.options) ? 'Options' : 'Value'}
                            </FieldLabel>
                            {renderFieldControl(activeField)}
                        </div> : <Menu className="forge-drawer-options" aria-label="Available filters">
                            {menuItems.filter(field => String(field.label || field.id).toLowerCase().includes(query.toLowerCase())).map(field => (
                                <MenuItem tagName="button" key={field.id} text={field.label} labelElement={<Icon name="lucide:chevron-right"/>}
                                    onClick={() => openField(field)}/>
                            ))}
                            {!visibleTemplate.length && <MenuItem disabled text="No filters are available."/>}
                        </Menu>}
                    </div>
                </> : <div className="forge-filter-dialog__fields">
                    {visibleTemplate.map((tpl) => (
                        <React.Fragment key={tpl.id}>
                            <FieldLabel {...typographyProps('label')} htmlFor={`forge-filter-${tpl.id}`} className="forge-filter-dialog__label">
                                {tpl.label}
                            </FieldLabel>
                            {renderFieldControl(tpl)}
                        </React.Fragment>
                    ))}
                </div>}
                {staleSelection && <div role="status">
                    {staleSelection.label || staleSelection.id} choices changed.
                    <Button variant="ghost" onClick={() => handleInputChange(staleSelection.id, '')}>Clear selection</Button>
                </div>}
                {!clearApplied && (!drawer || !sharedDesignSystem) && (!drawer || hasAppliedFilters)?<Button variant="ghost" onClick={handleClearFilters}>Clear filters</Button>:null}
            </Body>
            {(!drawer||activeField||changed||hasAppliedFilters)&&<Footer
                actions={[
                    <Button key="cancel" variant="ghost" onClick={onClose}>Cancel</Button>,
                    <Button key="ok" variant="primary" disabled={drawer&&(!changed||optionsUnavailable||!!staleSelection)} onClick={handleApplyFilters}>{drawer?'Apply':'OK'}</Button>,
                ]}
            />}
        </Frame>
    );
};

export default FilterDialog;
