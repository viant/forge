import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Tree, Tag } from '@blueprintjs/core';
import EmptyState from './EmptyState.jsx';
import TargetingChoiceList, {
    TargetingChoiceBreadcrumb, TargetingChoicesContext, TargetingDrawerTitleContext, TargetingDrawerToolbar,
    TargetingDrawerToolbarContext, useTargetingChoiceNavigation, useTargetingDrawerToolbar,
} from './TargetingChoiceList.jsx';
import TargetingValueRow from './primitives/TargetingValueRow.jsx';
import { useSignalEffect } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { buildTreeBrowserNodes } from './treeBrowserUtils.js';
import { treeBrowserHandlers } from "../hooks/index.js";
import { getLogger } from '../utils/logger.js';
import { formatDataSourceError } from '../utils/dataSourceError.js';
import './tree-browser.css';

export const DrawerTreeChoicesContext = createContext(null);

function DrawerTreeChoices({rows, onSelect, onClear, direction, title, multiple}) {
    const toolbar = useContext(TargetingDrawerToolbarContext);
    const register = toolbar?.register;
    const {levels, visible, current, heading, navigate} = useTargetingChoiceNavigation(rows);
    const leaves = visible.filter(row => !row.branch);
    const selected = leaves.filter(row => row.selected);
    const toggle = (rows, event) => rows.forEach(row => onSelect(row.record, row.nodePath, event));
    const actions = {
        clear: selected.length && toolbar?.canClear !== false ? onClear : undefined,
        [direction]: leaves.length && (multiple || leaves.length === 1)
            ? event => toggle(leaves.filter(row => !row.selected), event) : undefined,
    };
    useTargetingDrawerToolbar(register, actions);
    return <div ref={heading} tabIndex={-1} aria-label={current?.label || 'Targeting values'}>
        {!register && <TargetingDrawerToolbar actions={actions}/>}
        <TargetingChoiceBreadcrumb title={title || 'All values'} levels={levels} navigate={navigate}/>
        <ul className="forge-report-targeting-choices forge-targeting-choice-rows" aria-label="Targeting results">
            {visible.map(row => <li key={row.id}>
                <TargetingValueRow label={row.label} selection={row.selected ? direction : null}
                    canTarget={!row.branch && direction === 'include'} canExclude={!row.branch && direction === 'exclude'}
                    onExpand={row.branch ? () => navigate([...levels.map(level => level.id), row.id]) : undefined}
                    onChange={() => onSelect(row.record, row.nodePath)}/>
            </li>)}
        </ul>
    </div>;
}

function decorateNodes(nodes = [], expanded = new Set(), depth = 0, onNodeActivate = null, isNodeSelected = null, parentPath = []) {
    return nodes.map((node, index) => {
        const nodePath = [...parentPath, index];
        const childNodes = decorateNodes(node.childNodes || [], expanded, depth + 1, onNodeActivate, isNodeSelected, nodePath);
        const hasChildren = childNodes.length > 0;
        const secondary = String(node.secondaryLabel || '').trim();
        const rowClassName = [
            'forge-tree-browser-row',
            node.isLeaf ? 'is-leaf' : 'is-branch',
            depth === 0 ? 'is-root' : 'is-nested',
            `depth-${depth}`,
        ].join(' ');
        return {
            ...node,
            nodePath,
            isExpanded: expanded.has(node.id),
            hasCaret: hasChildren,
            icon: hasChildren ? (expanded.has(node.id) ? 'folder-open' : 'folder-close') : 'tag',
            isSelected: typeof isNodeSelected === 'function' ? !!isNodeSelected({ node, nodePath }) : false,
            childNodes,
            label: (
                <div
                    className={rowClassName}
                    data-tree-depth={depth}
                    data-tree-kind={node.isLeaf ? 'leaf' : (depth === 0 ? 'root' : 'branch')}
                    onClick={(event) => {
                        if (typeof onNodeActivate !== 'function') return;
                        event.preventDefault();
                        event.stopPropagation();
                        onNodeActivate({ ...node, nodePath }, event);
                    }}
                >
                    <div className="forge-tree-browser-main">
                        <span className="forge-tree-browser-label">{node.label}</span>
                        {secondary ? <Tag minimal className="forge-tree-browser-badge">{secondary}</Tag> : null}
                    </div>
                </div>
            ),
        };
    });
}

function treeSelectionRecord(node) {
    return {
        ...(node.nodeData || {}),
        label: String(node.nodeData?.label || node.label || '').trim(),
        displayPath: Array.isArray(node.nodeData?.path)
            ? node.nodeData.path.join(' / ') : String(node.nodeData?.displayPath || '').trim(),
        value: node.nodeData?.value ?? node.fullValue,
    };
}

export default function TreeBrowser(props) {
    useSignals();
    const drawerChoices = useContext(DrawerTreeChoicesContext);
    const targeting = useContext(TargetingChoicesContext);
    const targetingDrawerTitle = useContext(TargetingDrawerTitleContext);
    const { context, config = {}, isActive } = props;
    const { handlers, signals } = context;
    const { control } = signals;
    const selection = signals.selection?.value;
    const log = getLogger('tree');
    const [treeNodes, setTreeNodes] = useState([]);
    const [expanded, setExpanded] = useState(new Set());
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const events = treeBrowserHandlers(context, config);

    const rebuildTree = (collection) => {
        if (!Array.isArray(collection)) {
            setTreeNodes([]);
            return;
        }
        let rows = collection;
        try {
            if (events.onPrepareTreeData && events.onPrepareTreeData.isDefined()) {
                const transformed = events.onPrepareTreeData.execute({ collection, context });
                if (Array.isArray(transformed)) {
                    rows = transformed;
                } else if (Array.isArray(transformed?.collection)) {
                    rows = transformed.collection;
                }
            }
        } catch (e) {
            console.warn('TreeBrowser – onPrepareTreeData failed, using original collection', e);
        }
        setTreeNodes(buildTreeBrowserNodes(rows, config));
    };

    useSignalEffect(() => {
        const { loading, error } = control.value || {};
        setLoading(loading);
        setError(error);
        rebuildTree(handlers.dataSource.getCollection());
    });

    useEffect(() => {
        const data = handlers.dataSource.getCollection();
        if (Array.isArray(data) && data.length > 0) {
            rebuildTree(data);
            setLoading(false);
        } else {
            events.onInit.execute({});
        }
    }, [isActive]);

    const decoratedNodes = useMemo(
        () => decorateNodes(
            treeNodes,
            expanded,
            0,
            (node, event) => handleNodeClick(node, node.nodePath || [], event),
            ({ node, nodePath }) => handlers?.dataSource?.isSelected?.({ row: node?.nodeData, nodePath }),
        ),
        [treeNodes, expanded, handlers?.dataSource, selection]
    );

    const handleNodeExpand = (nodeData, nodePath, e) => {
        try { log.info('[expand]', { id: nodeData?.id, label: nodeData?.label, nodePath }); } catch (_) {}
        setExpanded((prev) => new Set(prev).add(nodeData.id));
        if (config.lazyExpand && (!nodeData.childNodes || nodeData.childNodes.length === 0) && events.onFolderSelect?.isDefined?.()) {
            events.onFolderSelect.execute({
                event: e,
                node: nodeData,
                nodePath,
                item: nodeData.nodeData || null,
                nodeData: nodeData.nodeData || null,
            });
        }
    };

    const handleNodeCollapse = (nodeData) => {
        setExpanded((prev) => {
            const next = new Set(prev);
            next.delete(nodeData.id);
            return next;
        });
    };

    const handleNodeClick = (nodeData, nodePath, e) => {
        if (!nodeData.isLeaf) {
            if (nodeData.isExpanded) {
                handleNodeCollapse(nodeData);
            } else {
                handleNodeExpand(nodeData, nodePath, e);
            }
            return;
        }

        const selected = treeSelectionRecord(nodeData);
        context?.handlers?.dataSource?.toggleSelection?.({
            nodePath,
            node: selected,
            row: selected,
            rowIndex: -1,
        });

        if (events.onNodeSelect?.isDefined?.() && events.onNodeSelect.handlerName?.() !== 'dataSource.toggleSelection') {
            events.onNodeSelect.execute({
                event: e,
                node: nodeData,
                nodePath,
                item: selected,
                row: selected,
                nodeData: selected,
            });
        }
    };

    const stageRows = useRef(null);
    stageRows.current = rows => {
        if (loading || error) throw new Error('The targeting values are not ready.');
        const selection = rows.map(row => row.selection);
        handlers.dataSource.setSelected({
            ...(context.dataSource.selectionMode === 'multi' ? {selection}
                : {selected: selection[0], rowIndex: -1, nodePath: rows[0]?.nodePath}),
        });
    };
    useLayoutEffect(() => {
        if (targeting) return targeting.registerStage(rows => stageRows.current(rows));
    }, [targeting]);
    const useDrawerChoices = Boolean(drawerChoices || targetingDrawerTitle) && !config.lazyExpand;
    if (targeting || useDrawerChoices && !loading && !error && treeNodes.length) {
        const choiceRows = (nodes, parentPath = []) => nodes.map((node, index) => {
            const nodePath = [...parentPath, index];
            const selection = treeSelectionRecord(node);
            return {
                id: node.id, label: selection.label, branch: !node.isLeaf, record: node, selection, nodePath,
                children: choiceRows(node.childNodes, nodePath),
                ...(targeting ? {allowed: Object.fromEntries(targeting.allowed.map(side => [side, node.isLeaf && !loading && !error]))}
                    : {selected: handlers.dataSource.isSelected?.({row: node.nodeData, nodePath})}),
            };
        });
        const rows = choiceRows(treeNodes);
        if (targeting) return <TargetingChoiceList choices={targeting} rows={rows} pending={loading} error={error && formatDataSourceError(error)}
            retry={() => handlers.dataSource.fetchCollection?.({})}/>;
        return <DrawerTreeChoices title={targetingDrawerTitle} rows={rows} onSelect={handleNodeClick}
            onClear={handlers.dataSource.resetSelection} direction={drawerChoices || 'include'}
            multiple={context.dataSource?.selectionMode === 'multi'}/>;
    }

    if (loading && decoratedNodes.length === 0) {
        return <div className="forge-tree-browser-state">Loading…</div>;
    }

    if (error && decoratedNodes.length === 0) {
        return <div className="forge-tree-browser-state forge-tree-browser-error">{formatDataSourceError(error)}</div>;
    }

    if (decoratedNodes.length === 0) {
        return <EmptyState icon="lucide:folder-open" title="No tree data" />;
    }

    return (
        <div className={`forge-tree-browser ${config.className || ''}`} style={config.style || {}}>
            <Tree
                contents={decoratedNodes}
                onNodeClick={handleNodeClick}
                onNodeExpand={handleNodeExpand}
                onNodeCollapse={handleNodeCollapse}
            />
        </div>
    );
}
