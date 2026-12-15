import NativeControlTarget from '../../runtime/NativeControlTarget.jsx';
import React from 'react';
import SharedIcon from '../../components/Icon.jsx';
import SearchableLookup from './SearchableLookup.jsx';
import { InputGroup, Button } from '@blueprintjs/core';
import { applyLookupSelection, multipleLookupCallback, openLookup, resolveLookupValue } from '../../utils/lookup.js';
import { createLookupOpenHandler } from './TextLookupHandlers.js';

export default function TextLookup(props) {
    return props.item?.variant === 'searchable-dropdown' && !multipleLookupCallback(props.item)
        ? <SearchableLookup {...props} />
        : <DialogTextLookup {...props} />;
}

function DialogTextLookup(props) {
    const { value = '', readOnly, context, item, adapter, onChange, ...rest } = props;

    const callback = multipleLookupCallback(item);
    const selectionOnly = Boolean(callback);
    const lifetime = React.useRef(null);
    React.useLayoutEffect(() => {
        if (!selectionOnly) return;
        const owner = {controller: new AbortController(), pending: false};
        lifetime.current = owner;
        return () => { owner.controller.abort(); lifetime.current = null; };
    }, [selectionOnly, callback?.handler, context, item.id, item.dataField, item.bindingPath, item.lookup, readOnly, rest.disabled]);
    const latest = React.useRef(null);
    latest.current = { item, context, adapter, value };

    const handleOpen = React.useMemo(() => createLookupOpenHandler(latest, async args => {
        const owner = lifetime.current;
        if (!owner) return openLookup(args);
        // Hosts may provide their own chooser without the dialog busy guard.
        if (owner.pending) return null;
        owner.pending = true;
        try {
            return await openLookup({...args, signal: owner.controller.signal});
        } finally {
            owner.pending = false;
        }
    }), []);

    const requestTrigger = item?.lookup?.requestTrigger === 'change' ? 'change' : 'blur';
    const requestVersion = React.useRef(0);
    React.useEffect(() => () => { ++requestVersion.current; }, []);
    const resolve = async (raw,strict=false) => {
        const version = ++requestVersion.current;
        if (selectionOnly || readOnly) return;
        if (!item?.lookup?.dataSource || !item?.lookup?.resolveInput) return;
        if (raw == null || String(raw).trim() === '') return;
        try {
            const resolved = await resolveLookupValue({ item, value: raw });
            if (!resolved || version !== requestVersion.current) return;
            await applyLookupSelection({
                item,
                context,
                adapter,
                outputs: item?.lookup?.outputs || [],
                record: resolved,
                strict,
            });
        } catch (e) {
            if(strict)throw e;
            console.error('lookup resolve failed', e);
        }
    };

    const hasAuthoredChange = item?.on?.some?.(entry => entry?.event === 'onChange');
    const edit = async (raw, strict = false) => {
        if (selectionOnly || readOnly || rest.disabled) return false;
        const next = raw?.target?.value ?? raw;
        const version = ++requestVersion.current;
        try {
            if (hasAuthoredChange && typeof onChange === 'function') {
                const change = strict ? onChange.operate || onChange : onChange;
                await change(next);
            } else {
                adapter.set(next);
            }
        } catch (error) {
            if (strict) throw error;
            return;
        }
        if (requestTrigger === 'change' && version === requestVersion.current) return resolve(next, strict);
    };
    const intent = item?.lookup?.intent || item?.intent || rest?.intent;
    const rightElement = React.useMemo(() => (
        <Button icon={<SharedIcon name="lucide:search"/>} minimal onClick={handleOpen} aria-label="Open lookup" disabled={readOnly || rest.disabled} data-forge-part="button" />
    ), [handleOpen, readOnly, rest.disabled]);

    return (
        <NativeControlTarget context={context} item={item} readOnly={readOnly===true} disabled={rest.disabled===true} value={value}
            validate={next=>typeof next==='string'?null:'lookup input must be a string'} actions={{click:()=>handleOpen.operate(),setValue:({value})=>edit(value,true)}}><InputGroup
            {...rest}
            intent={intent}
            className={[rest.className, 'forge-text-lookup'].filter(Boolean).join(' ')}
            value={value ?? ''}
            readOnly={readOnly || selectionOnly}
            onChange={edit}
            onBlur={event => {
                rest?.onBlur?.(event);
                if (requestTrigger === 'blur') void resolve(event.target.value);
            }}
            rightElement={rightElement}
        /></NativeControlTarget>
    );
}
