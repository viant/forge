import StudioIcon from '../Icon.jsx';
import React from "react";
import { Icon } from "@blueprintjs/core";

import { resolveKey } from "../../utils/selector.js";
import { resolveTableLink } from "../../utils/tableLink.js";
import { formatDashboardValue } from "./dashboardUtils.js";
import { resolveDashboardTableColumnValue } from "./dashboardTableValue.js";
import { resolveTableCellVisualState } from "./tableCellVisuals.js";
import { normalizeReportTableLink, resolveReportTableLink } from "../../reporting/reportTableLink.js";
import StatusChip, {statusChipTones} from "../StatusChip.jsx";
import {isTableStatusColumn, tableStatusChipText} from '../table/basic/tableCellBadge.js';
import {renderTableStatusCell} from '../table/tableCellContent.jsx';

export const toneColors = {
    info: {
        background: 'var(--forge-status-info-background, #ebf1f5)',
        border: 'var(--forge-status-info-border, #ced9e0)',
        text: 'var(--forge-status-info-foreground, #30404d)',
    },
    warning: {
        background: 'var(--forge-status-warning-background, #fff5d6)',
        border: 'var(--forge-status-warning-border, #f5c542)',
        text: 'var(--forge-status-warning-foreground, #8a5d00)',
    },
    danger: {
        background: 'var(--forge-status-danger-background, #fdecea)',
        border: 'var(--forge-status-danger-border, #db3737)',
        text: 'var(--forge-status-danger-foreground, #a82a2a)',
    },
    success: {
        background: 'var(--forge-status-success-background, #eef8f0)',
        border: 'var(--forge-status-success-border, #0f9960)',
        text: 'var(--forge-status-success-foreground, #0a6640)',
    },
};

export function titleizeDashboardKey(value = '') {
    return String(value || '')
        .replace(/[_-]+/g, ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, (match) => match.toUpperCase());
}

export function isDashboardStatusValue(value = '') {
    const normalized = String(value || '').trim().toLowerCase();
    return [
        'behind',
        'ahead',
        'on_track',
        'on track',
        'underpacing',
        'overpacing',
        'healthy',
        'warning',
        'watch',
        'critical',
        'active',
        'inactive',
    ].includes(normalized);
}

export function dashboardStatusTone(value = '') {
    return toneColors[dashboardStatusToneName(value)];
}

function dashboardStatusToneName(value = '') {
    const normalized = String(value || '').trim().toLowerCase();
    if (normalized === 'ahead' || normalized === 'on_track' || normalized === 'on track' || normalized === 'healthy' || normalized === 'active') {
        return 'success';
    }
    if (normalized === 'behind' || normalized === 'underpacing' || normalized === 'critical' || normalized === 'inactive') {
        return 'danger';
    }
    return 'warning';
}

export function formatDashboardTableCellText(cell, row, column, locale, formatValue = null) {
    const formatOptions = {
        timeZone: column?.timeZone || (column?.timeZoneSelector ? resolveKey(row, column.timeZoneSelector) : undefined),
    };
    // Legacy dashboard currency keeps its two-decimal default; authored reports
    // supply the native value formatter to honor their explicit column format.
    const tableFormat = !formatValue && column?.format === 'currency' ? 'currency2' : column?.format;
    if (typeof cell === 'number' || column?.format === 'date' || column?.format === 'dateTime' || column?.format === 'wallClockHour' || column?.format === 'wallClockDate') {
        return (formatValue || formatDashboardValue)(cell, tableFormat, locale, formatOptions);
    }
    return String(cell ?? '-');
}

export function renderExplicitReportTableCellVisual(cell, row, column, locale, formatValue = null) {
  const visualState = resolveTableCellVisualState(row, column);
    if (!visualState) {
        return null;
    }
    const text = formatDashboardTableCellText(cell, row, column, locale, formatValue);
    if (visualState.kind === 'dataBar') {
        const [background = 'var(--forge-surface-subtle, #dbeafe)', foreground = 'var(--forge-data-categorical-1, #2563eb)'] = visualState.palette || [];
        return (
            <span
                className="forge-dashboard-table-cell-visual forge-dashboard-table-cell-visual--data-bar"
                data-visual-kind="dataBar"
                style={{
                    position: 'relative',
                    display: 'inline-flex',
                    alignItems: 'center',
                    width: '100%',
                    minHeight: 24,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: "var(--forge-surface, #f7fafc)",
                    overflow: 'hidden',
                }}
            >
                <span
                    aria-hidden="true"
                    style={{
                        position: 'absolute',
                        left: 0,
                        top: 0,
                        bottom: 0,
                        width: `${Math.round(visualState.percent * 100)}%`,
                        minWidth: visualState.percent > 0 ? 6 : 0,
                        background: `linear-gradient(90deg, ${background} 0%, ${foreground} 100%)`,
                        opacity: 0.9,
                        borderRadius: 999,
                    }}
                />
                <span style={{ position: 'relative', zIndex: 1, fontWeight: 600, color: "var(--forge-text, #10243a)" }}>
                    {text}
                </span>
            </span>
        );
    }
    if (visualState.kind === 'progressBar') {
        const [background = 'var(--forge-surface-subtle, #e5edf5)', foreground = 'var(--forge-data-categorical-1, #2f6de1)'] = visualState.palette || [];
        return (
            <span
                className="forge-dashboard-table-cell-visual forge-dashboard-table-cell-visual--progress-bar"
                data-visual-kind="progressBar"
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    width: '100%',
                    minWidth: 96,
                }}
            >
                <span
                    aria-hidden="true"
                    style={{
                        position: 'relative',
                        display: 'inline-flex',
                        width: 64,
                        minWidth: 64,
                        height: 8,
                        borderRadius: 999,
                        background,
                        overflow: 'hidden',
                    }}
                >
                    <span
                        style={{
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            bottom: 0,
                            width: `${Math.round(visualState.percent * 100)}%`,
                            minWidth: visualState.percent > 0 ? 6 : 0,
                            borderRadius: 999,
                            background: foreground,
                        }}
                    />
                </span>
                <span style={{fontSize: '11px', fontWeight: 600, color: "var(--forge-text, #30404d)"}}>
                    {text}
                </span>
            </span>
        );
    }
    if (visualState.kind === 'sparkBar') {
        const [background = 'var(--forge-surface-subtle, #eef2f6)', foreground = 'var(--forge-data-categorical-1, #4c6fff)'] = visualState.palette || [];
        return (
            <span
                className="forge-dashboard-table-cell-visual forge-dashboard-table-cell-visual--spark-bar"
                data-visual-kind="sparkBar"
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    width: '100%',
                    minWidth: 72,
                }}
            >
                <span
                    aria-hidden="true"
                    style={{
                        position: 'relative',
                        display: 'inline-flex',
                        width: 40,
                        minWidth: 40,
                        height: 10,
                        alignItems: 'flex-end',
                        justifyContent: 'flex-start',
                        background: background,
                        borderRadius: 4,
                        overflow: 'hidden',
                        padding: '0 2px',
                    }}
                >
                    <span
                        style={{
                            display: 'inline-flex',
                            width: 8,
                            minWidth: 8,
                            height: `${Math.max(2, Math.round((visualState.percent || 0) * 10))}px`,
                            background: foreground,
                            borderRadius: 2,
                        }}
                    />
                </span>
                <span style={{fontSize: '11px', fontWeight: 600, color: "var(--forge-text, #30404d)"}}>
                    {text}
                </span>
            </span>
        );
    }
    if (visualState.kind === 'shareBar') {
        const segments = Array.isArray(visualState.segments) ? visualState.segments : [];
        let left = 0;
        return (
            <span
                className="forge-dashboard-table-cell-visual forge-dashboard-table-cell-visual--share-bar"
                data-visual-kind="shareBar"
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    width: '100%',
                    minWidth: 120,
                }}
            >
                <span
                    aria-hidden="true"
                    style={{
                        position: 'relative',
                        display: 'inline-flex',
                        width: 72,
                        minWidth: 72,
                        height: 8,
                        borderRadius: 999,
                        background: "var(--forge-surface-subtle, #e5edf5)",
                        overflow: 'hidden',
                    }}
                >
                    {segments.map((segment, index) => {
                        const width = Math.round((segment.percent || 0) * 100);
                        const element = (
                            <span
                                key={`${segment.label}-${index}`}
                                style={{
                                    position: 'absolute',
                                    left: `${Math.round(left * 100)}%`,
                                    top: 0,
                                    bottom: 0,
                                    width: `${width}%`,
                                    minWidth: segment.percent > 0 ? 4 : 0,
                                    background: segment.color,
                                }}
                            />
                        );
                        left += segment.percent || 0;
                        return element;
                    })}
                </span>
                <span style={{fontSize: '11px', fontWeight: 600, color: "var(--forge-text, #30404d)"}}>
                    {segments.map((segment) => `${segment.label} ${formatDashboardValue(segment.percent || 0, 'percentFraction', locale)}`).join(' · ')}
                </span>
            </span>
        );
    }
    const tone = toneColors[visualState.tone] || toneColors.info;
    const backgroundColor = visualState.backgroundColor || tone.background;
    const borderColor = visualState.borderColor || tone.border;
    const textColor = visualState.textColor || tone.text;
    if (visualState.kind === 'delta') {
        const numericValue = Number(visualState.value || 0);
        const formattedValue = formatDashboardValue(numericValue, column?.format, locale);
        const label = numericValue > 0 ? `+${formattedValue}` : String(formattedValue);
        const icon = numericValue > 0 ? '▲' : (numericValue < 0 ? '▼' : '•');
        return (
            <span
                className={`forge-dashboard-table-cell-visual forge-dashboard-table-cell-visual--delta forge-dashboard-table-cell-visual--${visualState.tone || 'info'}`}
                data-visual-kind="delta"
                data-visual-tone={visualState.tone || 'info'}
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    width: 'fit-content',
                    fontSize: '11px',
                    fontWeight: 700,
                    color: textColor,
                    background: backgroundColor,
                    border: `1px solid ${borderColor}`,
                    borderRadius: '999px',
                    padding: '3px 8px',
                }}
            >
                <span aria-hidden="true" style={{fontSize: '10px'}}>{icon}</span>
                <span>{label}</span>
            </span>
        );
    }
    if (visualState.kind === 'rank') {
        return (
            <span
                className="forge-dashboard-table-cell-visual forge-dashboard-table-cell-visual--rank"
                data-visual-kind="rank"
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    width: 'fit-content',
                    fontSize: '11px',
                    fontWeight: 700,
                    color: textColor,
                    background: backgroundColor,
                    border: `1px solid ${borderColor}`,
                    borderRadius: '999px',
                    padding: '3px 8px',
                }}
            >
                {visualState.label}
            </span>
        );
    }
    if (visualState.kind === 'badge') {
        const tone = statusChipTones.includes(visualState.tone) ? visualState.tone : 'info';
        return <StatusChip
            tone={tone}
            className={`forge-dashboard-table-cell-visual forge-dashboard-table-cell-visual--badge forge-dashboard-table-cell-visual--${tone}`}
            data-visual-kind="badge"
            data-visual-tone={visualState.tone || 'info'}
            style={{
                ...(visualState.backgroundColor ? {background: visualState.backgroundColor} : {}),
                ...(visualState.textColor ? {color: visualState.textColor} : {}),
            }}>
            {visualState.label || text}
        </StatusChip>;
    }
    return (
        <span
            className={`forge-dashboard-table-cell-visual forge-dashboard-table-cell-visual--${visualState.kind} forge-dashboard-table-cell-visual--${visualState.tone || 'info'}`}
            data-visual-kind={visualState.kind}
            data-visual-tone={visualState.tone || 'info'}
            style={{
                display: 'inline-flex',
                alignItems: 'center',
                width: 'fit-content',
                fontSize: '11px',
                fontWeight: 600,
                color: textColor,
                background: backgroundColor,
                border: `1px solid ${borderColor}`,
                borderRadius: '999px',
                padding: '3px 8px',
            }}
        >
            {visualState.label || text}
        </span>
    );
}

export function renderDashboardTableCell(cell, row, column, locale, context, formatValue = null) {
    const reportLink = resolveReportTableLink({
        row,
        column,
        value: cell,
        entityDetailHandlers: context?.handlers?.entityDetail,
    });
    const hasReportLink = !!normalizeReportTableLink(column?.link);
    const link = reportLink || (hasReportLink ? null : resolveTableLink({row, column, value: cell}));
    if (link) {
        const content = renderTableStatusCell(column, link.text) ?? link.text;
        if (link.kind === 'entityDetail') {
            return (
                <button
                    type="button"
                    title={link.title || link.text}
                    className="forge-dashboard-table-link"
                    style={{background: 'none', border: 'none', padding: 0, margin: 0, cursor: 'pointer'}}
                    onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        link.handler({ entityId: link.entityId, row, column, context });
                    }}
                >
                    {content}
                </button>
            );
        }
        if (link.kind === 'window') {
            return (
                <button
                    type="button"
                    title={link.title || link.text}
                    className="forge-dashboard-table-link"
                    style={{background: 'none', border: 'none', padding: 0, margin: 0, cursor: 'pointer'}}
                    onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        context?.handlers?.window?.openTarget?.({ target: link, context });
                    }}
                >
                    {content}
                </button>
            );
        }
        return (
            <a
                href={link.href}
                target={link.target}
                rel={link.rel}
                title={link.title || link.text}
                className="forge-dashboard-table-link"
                onClick={(event) => event.stopPropagation()}
            >
                {content}
            </a>
        );
    }
    const explicitVisual = renderExplicitReportTableCellVisual(cell, row, column, locale, formatValue);
    if (explicitVisual) {
        return explicitVisual;
    }
    const text = formatDashboardTableCellText(cell, row, column, locale, formatValue);
    const statusText = tableStatusChipText(text);
    const knownStatus = isDashboardStatusValue(text);
    if (statusText && column?.statusPresentation !== 'text' && (knownStatus || isTableStatusColumn(column))) {
        return <StatusChip tone={knownStatus ? dashboardStatusToneName(text) : 'neutral'}>{statusText}</StatusChip>;
    }
    const rawValue = resolveDashboardTableColumnValue(row, column, {preferDisplay: false});
    const icon = column?.displayIconMap && typeof column.displayIconMap === 'object'
        ? column.displayIconMap[String(rawValue)]
        : '';
    if (icon) {
        return (
            <span className="forge-dashboard-table-cell-with-icon" title={text} style={{display: 'inline-flex', alignItems: 'center', gap: 7}}>
                <Icon icon={<StudioIcon name={icon} className="bp6-icon" size={14}/>} size={14} aria-hidden="true" />
                <span>{text}</span>
            </span>
        );
    }
    return (
        <span className="forge-dashboard-table-cell-text" title={text}>
            {text}
        </span>
    );
}
