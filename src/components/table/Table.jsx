import React from 'react';
import Button from '../Button.jsx';
import './tableTheme.css';

// The shared grid owns the native table, column order, grouped headings and
// rows. Data-bound callers supply their state and cell bindings independently.
export default function Table({caption, columnTracks, heading, body, summary, children, ...props}) {
    return <table {...props} data-forge-component="table">
        {caption ? <caption>{caption}</caption> : null}
        {columnTracks}
        {heading}
        {body}
        {summary}
        {children}
    </table>;
}

export function TableRow({columns, renderCell, leading, trailing, children, ...props}) {
    return <tr {...props}>
        {leading}
        {columns?.map((column, index) => (
            <React.Fragment key={column.id ?? column.key ?? index}>
                {renderCell(column, index)}
            </React.Fragment>
        ))}
        {children}
        {trailing}
    </tr>;
}

export function TableHead({groups = [], groupLeading, groupTrailing, ...rowProps}) {
    return <thead>
        {groups.length > 0 ? <TableRow columns={groups}
            leading={groupLeading} trailing={groupTrailing}
            renderCell={group => <th scope="colgroup" colSpan={group.span}>{group.label}</th>}/> : null}
        <TableRow {...rowProps}/>
    </thead>;
}

export function TableRowLabel({label, depth, expandable, expanded, disabled, onToggle, children}) {
    return <span className="forge-table-hierarchy-label" style={{paddingInlineStart: depth * 20}}>
        {expandable ? <Button variant="ghost" size="compact" icon={expanded ? 'lucide:chevron-down' : 'lucide:chevron-right'}
            hideLabel aria-label={`${expanded ? 'Collapse' : 'Expand'} ${label}`} aria-expanded={expanded}
            disabled={disabled} onClick={onToggle}/> : <span className="forge-table-hierarchy-spacer"/>}
        {children}
    </span>;
}
