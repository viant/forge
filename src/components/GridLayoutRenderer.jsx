import {createControlDOMIdentity,ControlDOMIdentityProvider} from '../runtime/controlDOMIdentity.jsx';
import React, { useMemo, useId } from 'react';
import './GridLayoutRenderer.css';
import {useSignals} from '@preact/signals-react/runtime';
import ControlRenderer from './ControlRenderer.jsx';
import FieldLabel from './FieldLabel.jsx';
import {useInlineDrawerEditor} from './table/TableActionDrawer.jsx';
import {useForgeTheme, usesSharedDesignSystem} from './ThemeBoundary.jsx';
import {resolveGridAlignment} from './gridLayoutAlignment.js';
import {gridLayoutAttributes, gridLayoutItemAttributes} from './gridLayoutAppearance.js';
import {evaluatePlainVisibleWhen, trackVisibleWhen} from './visibleWhen.js';

export {resolveGridAlignment} from './gridLayoutAlignment.js';

// GridLayoutRenderer – coordinate-free auto-placement grid with colspan/rowspan
// Supports label-cells in two symmetric modes: left (default) and top.
// - Items are placed in reading order across logical widget grid of `columns`.
// - Each item may specify `columnSpan` and optional `rowSpan` (both default 1).
// - Labels render as separate grid cells when layout.labels.mode !== 'none'.

function clamp(n, min, max) {
    return Math.min(Math.max(n, min), max);
}

function placeItems(items, columns, dense = true) {
    // Occupancy grid: rows of columns booleans; grows as needed.
    const occ = [];
    const placements = [];

    function ensureRows(r) {
        while (occ.length < r) occ.push(new Array(columns).fill(false));
    }

    function rectFree(r, c, w, h) {
        ensureRows(r + h - 1);
        for (let rr = r - 1; rr < r - 1 + h; rr++) {
            for (let cc = c - 1; cc < c - 1 + w; cc++) {
                if (occ[rr][cc]) return false;
            }
        }
        return true;
    }

    function markRect(r, c, w, h) {
        for (let rr = r - 1; rr < r - 1 + h; rr++) {
            for (let cc = c - 1; cc < c - 1 + w; cc++) {
                occ[rr][cc] = true;
            }
        }
    }

    let flowRow = 1;
    let flowColumn = 1;
    items.forEach((item) => {
        let w = item?.columnSpan || 1;
        let h = item?.rowSpan || 1;

        if (w < 1) w = 1;
        if (h < 1) h = 1;
        if (w > columns) {
            console.warn(`Grid: item ${item.id || item.name || 'unknown'} columnSpan=${w} exceeds columns=${columns}; clamping.`);
            w = columns;
        }

        // Scan rows and columns to find first fit
        let placed = false;
        let r = dense ? 1 : flowRow;
        while (!placed) {
            ensureRows(r);
            const columnStart = !dense && r === flowRow ? flowColumn : 1;
            for (let c = columnStart; c <= columns; c++) {
                if (c + w - 1 > columns) break; // cannot fit on this row from column c
                if (rectFree(r, c, w, h)) {
                    markRect(r, c, w, h);
                    placements.push({ item, r, c, w, h });
                    if (!dense) {
                        const nextColumn = c + w;
                        if (nextColumn > columns) {
                            flowRow = r + h;
                            flowColumn = 1;
                        } else {
                            flowRow = r;
                            flowColumn = nextColumn;
                        }
                    }
                    placed = true;
                    break;
                }
            }
            if (!placed) r++;
        }
    });

    const rowCount = occ.length;
    return { placements, rowCount };
}

export function resolveGridSpacing(layout = {}, labelMode = 'left') {
    const gap = layout?.gap;
    const rowGap = layout?.rowGap;
    const columnGap = layout?.columnGap;
    if (labelMode === 'top') {
        return {
            rowGap: rowGap !== undefined ? rowGap : 6,
            columnGap: columnGap !== undefined ? columnGap : 12,
            controlPaddingBottom: 10,
        };
    }
    if (labelMode === 'left') {
        return {
            rowGap: rowGap !== undefined ? rowGap : 16,
            columnGap: columnGap !== undefined ? columnGap : 12,
            controlPaddingBottom: 0,
        };
    }
    return {
        rowGap: rowGap !== undefined ? rowGap : gap,
        columnGap: columnGap !== undefined ? columnGap : gap,
        controlPaddingBottom: 0,
    };
}

function buildContainerStyle(layout, rows) {
    const columns = layout?.columns || 1;
    const labels = layout?.labels || {};
    const labelMode = (labels.mode || 'left');
    const align = resolveGridAlignment(labels, labelMode);
    const spacing = resolveGridSpacing(layout, labelMode);

    const style = {
        width: '100%',
        display: 'grid',
    };

    if (labelMode === 'left') {
        const labelWidth = labels.width || 'max-content';
        const pair = `${labelWidth} 1fr`;
        style.gridTemplateColumns = `repeat(${columns}, ${pair})`;
        style.alignItems = align;
        style.gridAutoRows = labels.rowHeight || 'minmax(28px, auto)';
    } else if (labelMode === 'top') {
        // Columns are the logical widget columns
        style.gridTemplateColumns = `repeat(${columns}, 1fr)`;
        // Double rows to interleave label rows
        const track = 'auto';
        style.gridTemplateRows = `repeat(${rows}, ${track} ${track})`;
        style.alignItems = align;
    } else {
        // none: simple grid without label columns/rows
        style.gridTemplateColumns = `repeat(${columns}, 1fr)`;
        style.alignItems = align;
    }

    // Auto-placement is for peer containers, not interleaved field labels.
    if (labelMode === 'none' && layout.minColumnWidth) {
        style.gridTemplateColumns = `repeat(auto-fit, minmax(min(100%, ${layout.minColumnWidth}), 1fr))`;
        style.gridAutoFlow = 'row';
    }
    if (layout.appearance === 'document-flow') { delete style.gridTemplateRows; }
    else if (spacing.rowGap !== undefined) style.rowGap = spacing.rowGap;
    if (spacing.columnGap !== undefined) style.columnGap = spacing.columnGap;
    return style;
}

function mapToCss(pos, labelMode, hasLabel) {
    const { r, c, w, h } = pos;
    if (labelMode === 'left') {
        // control mapping
        const cStart = hasLabel ? (2 * c) : (2 * c - 1);
        const cSpan = hasLabel ? (2 * w - 1) : (2 * w);
        const ctrl = { gridColumn: `${cStart} / span ${cSpan}`, gridRow: `${r} / span ${h}` };
        // label cell mapping
        const label = hasLabel ? { gridColumn: `${2 * c - 1} / span 1`, gridRow: `${r} / span ${h}` } : null;
        return { ctrl, label };
    } else if (labelMode === 'top') {
        // control mapping
        const rStart = hasLabel ? (2 * r) : (2 * r - 1);
        const rSpan = hasLabel ? (2 * h - 1) : (2 * h);
        const ctrl = { gridRow: `${rStart} / span ${rSpan}`, gridColumn: `${c} / span ${w}` };
        const label = hasLabel ? { gridRow: `${2 * r - 1} / span 1`, gridColumn: `${c} / span ${w}` } : null;
        return { ctrl, label };
    }
    // none – no label cells
    const ctrl = { gridColumn: `${c} / span ${w}`, gridRow: `${r} / span ${h}` };
    return { ctrl, label: null };
}

export function resolveGridEntryContext(context, dataSourceRef) {
    if (dataSourceRef == null || dataSourceRef === '' || typeof context?.Context !== 'function') return context;
    return context.Context(dataSourceRef);
}

export default function GridLayoutRenderer({
    context,
    container,
    items,
    entries,
    renderEntry,
    renderControl,
    controlWrapperMode = 'none',
    handlers = {},
    state,
    baseDataSourceRef,
    style: styleOverride = {},
}) {
    useSignals();
    const sharedSystem = usesSharedDesignSystem(useForgeTheme());
    const inlineDrawer = useInlineDrawerEditor();
    const gridInstanceId=useId();
    const layout = container?.layout || {};
    const isFieldTracks = String(layout?.appearance || '').trim().toLowerCase() === 'field-tracks';
    const columns = layout?.columns || 1;
    const labels = layout?.labels || {};
    const labelMode = (labels.mode || 'left');
    const alignment = resolveGridAlignment(labels, labelMode);
    const cellAlignment = resolveGridAlignment(labels, labelMode, 'cell');
    const controlGap = labels?.controlGap !== undefined ? Number(labels.controlGap) : 8;
    const gridSpacing = resolveGridSpacing(layout, labelMode);
    const labelStyle = { ...(labels.style || labels.labelStyle || {}) };
    const sourceEntries = entries || items || [];
    sourceEntries.forEach((item) => {
        const dsRef = item?.dataSourceRef || baseDataSourceRef;
        const scoped = resolveGridEntryContext(context, dsRef);
        trackVisibleWhen(item?.visibleWhen, scoped);
        trackVisibleWhen(item?.hiddenWhen, scoped);
    });
    const visibleEntries = sourceEntries.filter((item) => {
        const dsRef = item?.dataSourceRef || baseDataSourceRef;
        const scoped = resolveGridEntryContext(context, dsRef);
        if (item?.visibleWhen && !evaluatePlainVisibleWhen(item.visibleWhen, scoped)) return false;
        if (item?.hiddenWhen && evaluatePlainVisibleWhen(item.hiddenWhen, scoped)) return false;
        return true;
    });

    const showRequiredMark = !inlineDrawer || visibleEntries.length > 1;
    const dense = layout?.dense !== false;
    const { placements, rowCount } = useMemo(() => placeItems(visibleEntries, columns, dense), [visibleEntries, columns, dense]);

    const containerStyle = useMemo(() => ({ ...styleOverride, ...buildContainerStyle(layout, rowCount) }), [layout, rowCount, styleOverride]);
    const collapseClass = String(layout?.collapseAt || '').trim().toLowerCase() === 'phone'
        ? 'forge-grid-collapse-phone'
        : '';
    const gridClassName = [container?.className, collapseClass].filter(Boolean).join(' ') || undefined;

    return (
        <div {...gridLayoutAttributes(layout)} className={gridClassName} style={containerStyle}
            data-forge-label-mode={labelMode}
            data-forge-label-alignment={alignment}>
            {placements.map(({ item, r, c, w, h }) => {
                const dsRef = item.dataSourceRef || baseDataSourceRef;
                const subCtx = resolveGridEntryContext(context, dsRef);
                const accessibility=createControlDOMIdentity({windowId:subCtx?.identity?.windowId,formId:container?.id || subCtx?.identity?.dataSourceRef,controlId:item.id || item.name,instanceId:gridInstanceId});
                const hasLabel = !!item.label && !item.hideLabel && !item.isStandalone && labelMode !== 'none';
                accessibility.labelOwned=hasLabel;
                const pos = { r, c, w, h };
                const css = labelMode === 'none' && layout.minColumnWidth
                    ? {ctrl: {}, label: null}
                    : mapToCss(pos, labelMode, hasLabel);

                if (typeof renderEntry === 'function') {
                    return (
                        <ControlDOMIdentityProvider key={`${item.id || item.name || `${r}-${c}`}-frag`} value={accessibility}>
                            {renderEntry({
                                entry: item,
                                context: subCtx,
                                css,
                                hasLabel,
                                labelMode,
                                handlers,
                                state,
                                container,
                                layoutItemProps: gridLayoutItemAttributes(item),
                                accessibility,
                            })}
                        </ControlDOMIdentityProvider>
                    );
                }

                const required = !!(item.required || item.properties?.required);
                const labelProps = {
                    className: 'forge-grid-label',
                    id: accessibility.labelId,
                    htmlFor: accessibility.controlId,
                    'data-forge-part': 'label',
                    'data-forge-field-id': isFieldTracks ? (item.id || item.name || undefined) : undefined,
                    style: {display: 'flex', alignItems: cellAlignment, ...labelStyle, ...css.label},
                };
                const labelNode = hasLabel && (sharedSystem || isFieldTracks
                    ? <FieldLabel {...labelProps} required={required && showRequiredMark} help={item.tooltip}>{item.label}</FieldLabel>
                    : <label {...labelProps} title={item.tooltip || undefined}>
                        <span>{item.label}</span>
                        {required && showRequiredMark && <span aria-hidden="true">&nbsp;*</span>}
                    </label>);

                // Control cell
                const controlItem = hasLabel || isFieldTracks ? { ...item, wrapper: controlWrapperMode } : item;
                const requiredEditable = required && !item?.readOnly && !item?.disabled;
                const ownsRequiredFrame = ['none', 'control-only'].includes(controlItem.wrapper) || controlItem.isStandalone === true;
                const ev = handlers[item.id]?.events || {};
                const st = handlers[item.id]?.stateEvents || {};
                const ctrlNode = (
                    <div
                        key={`${item.id || item.name}-control`}
                        className={['forge-grid-control-cell', requiredEditable && ownsRequiredFrame ? 'forge-required-input' : ''].filter(Boolean).join(' ')}
                        data-forge-part={isFieldTracks ? 'control' : undefined}
                        data-forge-field-id={isFieldTracks ? (item.id || item.name || undefined) : undefined}
                        data-forge-control-id={item.id || undefined}
                        style={{
                            display: 'flex',
                            alignItems: cellAlignment,
                            marginLeft: (labelMode === 'left' ? controlGap : 0),
                            paddingBottom: gridSpacing.controlPaddingBottom || 0,
                            boxSizing: 'border-box',
                            ...css.ctrl,
                        }}
                    >
                        {(() => {
                            const rendered = typeof renderControl === 'function'
                                ? renderControl({
                                    item: controlItem,
                                    sourceItem: item,
                                    accessibility,
                                    context: subCtx,
                                    container,
                                    events: ev,
                                    stateEvents: st,
                                    state,
                                })
                                : undefined;
                            if (rendered !== undefined) {
                                if(React.isValidElement(rendered) && rendered.props.id === item.id) return React.cloneElement(rendered,{id:accessibility.controlId});
                                return rendered;
                            }
                            return <ControlRenderer
                                key={`${item.id || item.name}`}
                                item={controlItem}
                                context={subCtx}
                                container={container}
                                events={ev}
                                stateEvents={st}
                                state={state}
                            />;
                        })()}
                    </div>
                );

                return (
                    <ControlDOMIdentityProvider key={`${item.id || item.name}-frag`} value={accessibility}>
                        {labelNode}
                        {ctrlNode}
                    </ControlDOMIdentityProvider>
                );
            })}
        </div>
    );
}
