import React, {useId, useMemo} from 'react';
import WindowContent from '../../components/WindowContent.jsx';
import {getWindowContext} from '../../core/context/registry.js';
import {SettingProvider} from '../../core/context/Setting.jsx';
import Typography from '../../components/Typography.jsx';

// Synthetic catalog data. The native table, drawer and form own the workflow.
const fields = [
    ['name', 'Record name'], ['owner', 'Owner'], ['status', 'Status'], ['category', 'Category'],
    ['reference', 'Reference'], ['priority', 'Priority'], ['department', 'Department'],
    ['workspace', 'Workspace'], ['region', 'Region'], ['source', 'Source'], ['audience', 'Audience'],
    ['language', 'Language'], ['format', 'Format'], ['version', 'Version'], ['reviewer', 'Reviewer'],
    ['visibility', 'Visibility'], ['retention', 'Retention'], ['notes', 'Notes'],
];
const initial = [{id: 1, name: 'Design foundations'}, {id: 2, name: 'Research digest'}];
const draftSource = {id: 'draft', autoFetch: false};
const writerSource = {
    id: 'writer', autoFetch: false, replayPendingFetchOnRestore: false,
    service: {uri: '/catalog-example/write'}, selectors: {data: 'data'},
};
const metadata = {
    namespace: 'example',
    actions: {code: `({openField:({context,execution}) => {
        context.Context('draft').handlers.dataSource.setFormData({values:{}});
        return context.handlers.window.openDialog({context,execution:{args:execution.args}});
    }})`},
    dataSource: {
        draft: draftSource,
        writer: writerSource,
        rows: {
            id: 'rows', cardinality: 'collection', service: {uri: '/catalog-example/rows'}, selectors: {data: 'data'},
            uniqueKey: [{field: 'id'}], selectionMode: 'multi',
        },
    },
    view: {dataSourceRef: 'rows', content: {id: 'root', sizingMode: 'content', containers: [{
        id: 'records', dataSourceRef: 'rows', fetchData: true, sizingMode: 'content',
        table: {
            presentation: 'catalog',
            columns: [{id: 'name', name: 'Record name'}],
            toolbar: {items: [{id: 'actions', type: 'menu', label: 'Actions', align: 'left', menuItems: [{
                id: 'bulk', label: 'Bulk Edit', appearance: 'drawer', requiresSelection: true,
                menuItems: fields.map(([id, label]) => ({
                    id, label, on: [{event: 'onClick', handler: 'example.openField', args: [`edit-${id}`]}],
                })),
            }, {
                id: 'edit-record-name', label: 'Edit record name', requiresSelection: true,
                on: [{event: 'onClick', handler: 'example.openField', args: ['edit-record-name']}],
            }]}]},
        },
    }]}},
    dialogs: [...fields.map(([id, label]) => ({
        id: `edit-${id}`, title: label, dataSourceRef: 'draft', fetchOnOpen: false,
        properties: {searchable: false},
        content: {id: 'field-editor', dataSourceRef: 'draft', fetchData: false,
            draftForm: {submit: {commandId: `update-${id}`, dataSourceRef: 'writer'}},
            items: [{id: 'new-value', dataField: id, scope: 'form', type: 'text', label: 'Value'}],
        },
        actions: [{id: 'cancel', label: 'Cancel', close: true}],
    })), {
        id: 'edit-record-name', title: 'Edit record name', dataSourceRef: 'draft', fetchOnOpen: false,
        properties: {presentation: 'action-drawer', drawerSize: 'compact', searchable: false},
        content: {id: 'record-form', dataSourceRef: 'draft', fetchData: false, containers: [{
            id: 'record-name-draft', className: 'forge-drawer-footer-form', dataSourceRef: 'draft', fetchData: false,
            draftForm: {wrapContent: true, submit: {commandId: 'update-record-name', dataSourceRef: 'writer'}},
            items: [{id: 'name-value', dataField: 'name', scope: 'form', type: 'text', label: 'Record name'}],
        }]},
    }],
};
const connectorConfig = {window: {service: {uri: '/catalog-example/window'}}};

export default function BulkEditDrawerExample() {
    const id = useId();
    const window = useMemo(() => ({windowId: `catalog-bulk-edit-${id}`, windowKey: 'bulk-edit', isInTab: false}), [id]);
    const services = useMemo(() => ({
        dataConnectorTransport: async ({dataSourceRef}) => {
            if (dataSourceRef === 'rows') return {data: initial};
            if (dataSourceRef !== 'writer') return {data: []};
            const root = getWindowContext(window.windowId);
            const source = root.Context('rows');
            const values = root.Context('draft').handlers.dataSource.getFormData();
            const selected = new Set(source.signals.selection.peek().selection.map(row => row.id));
            const rows = source.signals.collection.peek().map(row => selected.has(row.id) ? {...row, ...values} : row);
            source.handlers.dataSource.setCollection(rows);
            return {data: rows.filter(row => selected.has(row.id))};
        },
    }), [window]);
    return <div className="catalog-stack">
        <Typography as="p" typeRole="small" className="catalog-muted">Select a sample row and open Actions. Choose Bulk Edit or Edit record name to see the Reset and Save footer.</Typography>
        <SettingProvider connectorConfig={connectorConfig} services={services}>
            <WindowContent window={window} selectedMetadata={metadata}/>
        </SettingProvider>
    </div>;
}
