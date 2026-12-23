import React from 'react';
import {useSignals} from '@preact/signals-react/runtime';
import {resolveWidgetPresentation} from '../../../runtime/WidgetRenderer.jsx';
import NativeControlTarget from '../../../runtime/NativeControlTarget.jsx';
import {ScopedChildContainer} from '../../Container.jsx';
import {resolveDynamicDataSourceRef} from '../../../runtime/dataSourceRef.js';
import {useControlEvents as buildControlEvents} from '../../../hooks/event.js';
import {getWidget} from '../../../runtime/widgetRegistry.jsx';
import {MissingDataSourceReferenceError} from '../../../core/context/dataSourceReference.js';
import {resolveLinkTarget} from '../../../utils/linkTarget.js';
import {isDisplayValuePresent, mapDisplayValue} from '../../../utils/formatValue.js';
import {widgetControlActions} from '../../../core/ui/controlActions.js';
import {resolveChildContext, isContainerVisible, trackContainerVisibility, trackVisibleWhen} from '../../visibleWhen.js';
import {permissionBoundaryAllows} from '../../primitives/PermissionBoundary.jsx';
import {DetailsBreadcrumbs} from './DetailsPageHeader.jsx';

const optionalSource = read => {
    try {return read();} catch (error) {
        // Same render-only omission as MissingDataSourceBoundary. Other errors
        // retain their native path; no fallback source or result is created.
        if (error instanceof MissingDataSourceReferenceError) return undefined;
        throw error;
    }
};
const scopeFor = (region, context) => resolveChildContext(context, resolveDynamicDataSourceRef(region, context));
export function visibleDetailsSlot(region, context) {
    if (!region) return false;
    return optionalSource(() => {
        const scope = scopeFor(region, context);
        trackContainerVisibility(region, scope);
        trackVisibleWhen(region.permissionBoundary?.visibleWhen, scope);
        return isContainerVisible(region, scope) && permissionBoundaryAllows(region.permissionBoundary, scope);
    }) === true;
}

function presentationFor(item, context) {
    const scope = resolveChildContext(context, resolveDynamicDataSourceRef(item, context));
    const handlers = buildControlEvents(scope, [item])[item.id] || {};
    return resolveWidgetPresentation({item, context: scope,
        events: handlers.events || {}, stateEvents: handlers.stateEvents || {}});
}

function displayFrom(presentation, item, register = true) {
    if (!presentation) return undefined;
    const Label = getWidget('label');
    const props = presentation.widgetProps;
    const display = {...item, type: 'label', widget: undefined, link: undefined, mutationCommand: undefined,
        hideLabel: true, label: undefined, ariaLabel: undefined,
        on: item.on?.filter(event => ['onValue', 'onProperties', 'onVisible'].includes(event.event))};
    const content = <Label value={props.value} format={props.format} locale={props.locale}
            timeZone={props.timeZone} currency={props.currency} item={display} hideLabel
            data-forge-control-id={item.id} as="span" className="forge-details-slot-value"/>;
    return {hasValue: isDisplayValuePresent(props.value), value: mapDisplayValue(props.value, item.valueMap), rawValue: props.value,
        content: register ? <NativeControlTarget context={presentation.resolvedContext} item={display}
            readOnly value={props.value}>{content}</NativeControlTarget> : content};
}

// Reuse the same native presentation resolver once, including scoped bindings,
// legacy onValue/onProperties, visibility, currency and valueMap semantics.
export function readDetailsSlot(region, context) {
    if (!visibleDetailsSlot(region, context)) return undefined;
    return optionalSource(() => {
        const scope = scopeFor(region, context);
        const values = (region.items || []).flatMap(original => {
            const item = {...original, type: 'label', widget: undefined, link: undefined, mutationCommand: undefined,
                lookup: undefined, on: original.on?.filter(event => ['onValue', 'onProperties', 'onVisible'].includes(event.event))};
            const display = displayFrom(presentationFor(item, scope), item);
            return display ? [display] : [];
        });
        return values.length ? {hasValue: values.some(value => value.hasValue), value: values.length === 1 ? values[0].value : undefined,
            rawValue: values.length === 1 ? values[0].rawValue : undefined,
            content: <>{values.map((value, index) => <React.Fragment key={index}>{value.content}</React.Fragment>)}</>} : undefined;
    });
}

export function DetailsActionSlot({region, context}) {
    useSignals();
    if (!visibleDetailsSlot(region, context)) return null;
    return <ScopedChildContainer container={{...region, role: undefined}} context={context}
        dataSourceRef={resolveDynamicDataSourceRef(region, context)} sizingMode="content"/>;
}

function readCrumb(entry) {
    if (!entry.path.every(({region, context}) => visibleDetailsSlot(region, context))) return undefined;
    return optionalSource(() => {
        const {region, context} = entry;
        const scope = scopeFor(region, context);
        const item = region.items?.[0];
        if (!item) return undefined;
        const presentation = presentationFor(item, scope);
        if (!presentation) return undefined;
        const props = presentation.widgetProps;
        const target = props.link && resolveLinkTarget({linkConfig: props.link, value: props.value,
            context: presentation.resolvedContext});
        const invoke = typeof props.onClick === 'function' ? props.onClick : target?.kind === 'window' ? event => {
            event?.preventDefault?.();
            return presentation.resolvedContext.handlers?.window?.openTarget?.({target, context: presentation.resolvedContext});
        } : undefined;
        const passive = region.containers?.find(child => child.role === 'details-breadcrumb-label');
        const display = passive ? readDetailsSlot(passive, scope) : displayFrom(presentation, item, false);
        return {display, invoke, item, context: presentation.resolvedContext, value: props.value,
            registeredActions: widgetControlActions({item: {...item, widget: presentation.widgetKey}, props}),
            readOnly: props.readOnly === true,
            href: target?.kind === 'external' ? target.href : undefined,
            target: target?.target, rel: target?.rel,
            disabled: props.disabled === true || (presentation.widgetKey === 'button' && (props.readOnly === true || props.loading === true))};
    });
}

function collectCrumbs(regions, context, path = [], compact = false) {
    return regions.flatMap(region => {
        const next = [...path, {region, context}];
        if (!visibleDetailsSlot(region, context)) return [];
        if (region.role === 'details-breadcrumb-compact') {
            return collectCrumbs(region.containers || [], scopeFor(region, context), next, true);
        }
        return region.role === 'details-breadcrumb-parent' ? [{region, context, path: next, compact}] : [];
    });
}

export function AuthoredDetailsBreadcrumbs({container, context}) {
    useSignals();
    const regions = container.containers || [];
    const entryFor = role => {
        const region = regions.find(child => child.role === role);
        return region ? {region, context, path: [{region, context}]} : undefined;
    };
    const activate = entry => event => {
        const current = readCrumb(entry);
        if (!current || current.disabled) return false;
        return current.invoke?.(event);
    };
    const wrap = (entry, current) => child => <NativeControlTarget context={current.context} item={current.item}
        value={current.value} disabled={current.disabled} readOnly={current.readOnly}
        actions={Object.fromEntries(Object.keys(current.registeredActions).map(action => [action, params => {
            const live = readCrumb(entry);
            if (!live || live.disabled || live.readOnly) return false;
            return live.registeredActions[action]?.(params);
        }]))}
        invokeState={() => {
            const live = readCrumb(entry);
            return {visible: !!live, disabled: !live || live.disabled, readOnly: live?.readOnly === true};
        }}>{child}</NativeControlTarget>;
    const homeEntry = entryFor('details-breadcrumb-home');
    const home = homeEntry && readCrumb(homeEntry);
    const current = entryFor('details-breadcrumb-current');
    const currentDisplay = current && readDetailsSlot(current.region, context);
    const parents = collectCrumbs(regions, context).flatMap(entry => {
        const crumb = readCrumb(entry);
        if (!crumb) return [];
        return [{key: entry.region.id, label: entry.region.title, name: crumb.display?.content,
            disabled: crumb.disabled, compact: entry.compact,
            ...(crumb.invoke ? {onClick: activate(entry)} : {}), href: crumb.href, target: crumb.target, rel: crumb.rel,
            wrap: wrap(entry, crumb)}];
    });
    return <DetailsBreadcrumbs showHome={!!(home?.invoke || home?.href)}
        homeAction={home && {...home, onClick: home.invoke ? activate(homeEntry) : undefined, wrap: wrap(homeEntry, home)}}
        parents={parents} compactCollapseCount={parents.filter(parent => parent.compact).length} fit={container.appearance === 'fit'}
        current={currentDisplay ? {label: current.region.title, name: currentDisplay.content} : undefined}/>;
}
