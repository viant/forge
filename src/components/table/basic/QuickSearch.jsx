import UnifiedIcon from '../../Icon.jsx';
import NativeControlTarget from '../../../runtime/NativeControlTarget.jsx';
import React, {useLayoutEffect, useRef, useState} from 'react';
import {Button, InputGroup} from '@blueprintjs/core';
import {useSignals} from '@preact/signals-react/runtime';
import {useForgeTheme, usesSharedDesignSystem} from '../../ThemeBoundary.jsx';
import {TextInput} from '../../../packs/blueprint/index.jsx';

export function quickSearchFields(columns, binding) {
    if (!binding?.parameter || !Array.isArray(binding.columns)) return undefined;
    const displayed = new Set(columns.filter(column => column.visible !== false || column.nonExcludable).map(column => column.id));
    return binding.columns.filter(id => displayed.has(id));
}

export function updateQuickSearch(context, field, value, fieldsParameter, fields) {
    const current = context?.signals?.input?.peek?.() || {};
    const filter = {...(current.filter || {})};
    if (String(value).trim()) {
        filter[field] = value;
        if (fieldsParameter && fields) filter[fieldsParameter] = fields;
    } else {
        delete filter[field];
        if (fieldsParameter) delete filter[fieldsParameter];
    }
    // setFilter resets the page and owns the filter mode's fetch decision.
    // A client-pagination setPage call would cancel a server-filter request.
    return context.handlers.dataSource.setFilter({filter});
}

export function quickSearchField(item, binding) {
    return String(binding?.queryParameter || item?.dataField || item?.properties?.field || '').trim();
}

export default function QuickSearch({context, item, columns = [], disabled = false, onCommit}) {
    useSignals();
    const sharedDesignSystem = usesSharedDesignSystem(useForgeTheme());
    const fieldAppearance = item?.appearance === 'field'
        && (sharedDesignSystem || item?.properties?.searchVisibleColumns === true);
    const windowFormBinding = item?.scope === 'windowForm';
    const binding = windowFormBinding || onCommit ? undefined : item?.properties?.visibleFields;
    const field = quickSearchField(item, binding);
    const label = item?.properties?.label || 'Name contains';
    const trigger = fieldAppearance || item?.properties?.requestTrigger === 'change' ? 'change' : 'blur';
    const [expanded, setExpanded] = useState(false);
    const input = useRef(null), button = useRef(null);
    const value = String((windowFormBinding ? context?.signals?.windowForm?.value?.[field] : context?.signals?.input?.value?.filter?.[field]) ?? '');
    const [draft, setDraft] = useState(value);
    const committed = useRef(value);
    const fields = React.useMemo(() => quickSearchFields(columns, binding), [columns, binding]);
    const fieldsParameter = fields && binding.parameter;
    useLayoutEffect(() => {
        if (!fieldsParameter || !value.trim() || disabled) return;
        const previous = context.signals.input.peek()?.filter?.[fieldsParameter];
        if (Array.isArray(previous) && previous.length === fields.length && fields.every((id, index) => id === previous[index])) return;
        updateQuickSearch(context, field, value, fieldsParameter, fields);
    }, [context, field, value, fieldsParameter, fields, disabled]);
    useLayoutEffect(() => { committed.current = value; setDraft(value); if (value) setExpanded(true); }, [value]);
    const commit = (next,strict=false) => {
        if (next === committed.current) return;
        committed.current = next;
        if (windowFormBinding && context?.signals?.windowForm) context.signals.windowForm.value = {...context.signals.windowForm.peek(), [field]: next};
        if (typeof onCommit === 'function') return (strict&&onCommit.operate?onCommit.operate:onCommit)({target:{value:next}});
        return updateQuickSearch(context,field,next,fieldsParameter,fields);
    };
    useLayoutEffect(() => { if (expanded) input.current?.focus(); }, [expanded]);
    if (!field) return null;
    const close = () => {
        setDraft('');
        commit('');
        setExpanded(false);
        if (fieldAppearance) input.current?.focus(); else button.current?.focus();
    };
    const SearchInput = fieldAppearance ? TextInput : InputGroup;
    const changeDraft = next => {
        setDraft(next);
        if (trigger === 'change') commit(next);
    };
    return <NativeControlTarget context={context} item={{...item,scope:windowFormBinding?'windowForm':'filter',dataField:field}} disabled={disabled} value={value}
        validate={next=>typeof next==='string'?null:'search text must be a string'} actions={{setValue:({value:next})=>{setDraft(next);setExpanded(true);return commit(next,true);},click:()=>expanded?close():setExpanded(true)}}><div className="forge-quick-search">
        {!fieldAppearance && <Button type="button" icon={<UnifiedIcon name="search"/>} minimal elementRef={button}
            className="forge-toolbar-action is-icon-only"
            disabled={disabled} aria-label={expanded ? 'Close quick search' : `Search: ${label}`}
            title={expanded ? 'Clear and close quick search' : label}
            aria-expanded={expanded} aria-pressed={expanded || !!value}
            onClick={() => expanded ? close() : setExpanded(true)}/>}
        {expanded || fieldAppearance ? <SearchInput inputRef={input} type="search" value={draft}
            className={`forge-quick-search-input${fieldAppearance?' forge-list-page__search':''}`} data-forge-part="input"
            leftElement={fieldAppearance?<UnifiedIcon name="lucide:search" className="bp6-icon"/>:undefined}
            aria-label={fieldAppearance ? item?.properties?.placeholder || label : label} placeholder={fieldAppearance ? item?.properties?.placeholder || label : `${label}…`} disabled={disabled}
            onChange={fieldAppearance ? changeDraft : event => changeDraft(event.target.value)}
            onBlur={event => { if (event.relatedTarget !== button.current) commit(event.target.value); }}
            onKeyDown={event => {if (event.key === 'Enter') {event.preventDefault(); commit(draft);} if (event.key === 'Escape') {event.preventDefault(); close();}}}/> : null}
    </div></NativeControlTarget>;
}
