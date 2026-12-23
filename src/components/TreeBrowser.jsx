import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Tree, Tag } from '@blueprintjs/core';
import EmptyState from './EmptyState.jsx';
import Button from './Button.jsx';
import TargetingChoiceList, {TargetingChoicesContext} from './TargetingChoiceList.jsx';
import Icon from './Icon.jsx';
import {getWidget} from '../runtime/widgetRegistry.js';
import { useSignalEffect } from '@preact/signals-react';
import { useSignals } from '@preact/signals-react/runtime';
import { buildTreeBrowserNodes } from './treeBrowserUtils.js';
import { treeBrowserHandlers } from "../hooks/index.js";
import { getLogger } from '../utils/logger.js';
import { formatDataSourceError } from '../utils/dataSourceError.js';
import './tree-browser.css';

export const DrawerTreeChoicesContext = createContext(null);

function DrawerTreeChoices({nodes, onSelect, direction}) {
    const [branch, setBranch] = useState([]);
    const Checkbox = getWidget('checkbox');
    const listHeading = useRef(null);
    const levels = [];
    let rows = nodes;
    for (const id of branch) {
        const match = rows.find(node => node.id === id);
        if (!match) break;
        levels.push(match);
        rows = match.childNodes;
    }
    const browse = path => {
        setBranch(path);
        listHeading.current?.focus();
    };
    return <div ref={listHeading} tabIndex={-1} aria-label="Targeting values">
        {!!levels.length && <nav className="forge-report-targeting-path" aria-label="Targeting location">
            <Button variant="link" size="compact" onClick={() => browse([])}>All values</Button>
            {levels.map((entry, index) => <React.Fragment key={entry.id}>
                <Icon name="lucide:chevron-right" aria-hidden="true"/>
                {index === levels.length - 1 ? <span aria-current="page">{entry.label}</span>
                    : <Button variant="link" size="compact" onClick={() => browse(branch.slice(0, index + 1))}>{entry.label}</Button>}
            </React.Fragment>)}
        </nav>}
        <ul className="forge-report-targeting-choices">
            {rows.map(node => <li key={node.id}>
                {node.isLeaf ? <Checkbox label={String(node.nodeData?.label || node.nodeData?.name || node.nodeData?.displayName || node.label)}
                    className={node.isSelected ? 'forge-targeting-selected forge-targeting-selected--' + direction : undefined}
                    value={node.isSelected} onChange={() => onSelect(node, node.nodePath)}>
                    {node.isSelected && <Icon name={direction === 'exclude' ? 'lucide:x' : 'lucide:check'} size={16}
                        aria-hidden="true" className="forge-targeting-selected__mark"/>}
                </Checkbox>
                    : <Button variant="ghost" className="forge-report-targeting-branch" onClick={() => browse([...levels.map(item => item.id), node.id])}>
                        {node.label}<Icon name="lucide:chevron-right" aria-hidden="true"/>
                    </Button>}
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
    if (targeting) {
        const choiceRows = nodes => nodes.map(node => ({
            id: node.id, label: String(node.nodeData?.label || node.label), branch: !node.isLeaf,
            selection: treeSelectionRecord(node), nodePath: node.nodePath,
            children: choiceRows(node.childNodes),
            allowed: Object.fromEntries(targeting.allowed.map(side => [side, node.isLeaf && !loading && !error])),
        }));
        return <TargetingChoiceList choices={targeting} rows={choiceRows(decoratedNodes)} pending={loading} error={error && formatDataSourceError(error)}
            retry={() => handlers.dataSource.fetchCollection?.({})}/>;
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

    if (drawerChoices && !config.lazyExpand) return <DrawerTreeChoices nodes={decoratedNodes} onSelect={handleNodeClick} direction={drawerChoices}/>;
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
