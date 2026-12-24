import StudioIcon from '../Icon.jsx';
import React from 'react';
import {Button, Checkbox, InputGroup} from '@blueprintjs/core';
import EmptyState from '../EmptyState.jsx';
import {TextInput} from '../../packs/blueprint/index.jsx';
import TargetingChoiceList, {
  TargetingChoiceBreadcrumb, TargetingChoicesContext, TargetingDrawerTitleContext, TargetingDrawerToolbar,
  TargetingDrawerToolbarContext, resolveTargetingChoicePath, useTargetingChoiceNavigation, useTargetingDrawerToolbar,
} from '../TargetingChoiceList.jsx';
import {DrawerTreeChoicesContext} from '../TreeBrowser.jsx';
import {formFieldValue} from '../../runtime/formFieldValue.js';
import {useSignals} from '@preact/signals-react/runtime';
import {resolveSelector, setSelector} from '../../utils/selector.js';
import {toggleTreeSelection} from './workflowModels.js';
import {canBulkEditTreeNode, completeTreeSelection, cycleLeafTreeSelection, inheritedTreeSelection, leafCycleStates, leafSelectionIndex, leafTreeSelection, matchesTreeSearch, projectTreeDraftRows, protectTreeSelection, treeBulkCandidates, treeDisabledIds, setAllTreeSelection, treeSelectionView, updateLeafTreeSelection, updateTreeSelection} from './treeEditorSelection.js';
import MutationCommand from './MutationCommand.jsx';
import TargetingValueRow from './TargetingValueRow.jsx';
import {useTreeEditorChildren} from './useTreeEditorChildren.js';

function TreeNodes({nodes, spec, selected, excluded, onToggle, descendants, expanded, onExpand, selectionView, inherited, lazy, pending, disabledIds, drawerDirection, targetingRows, drilldown, level = 0}) {
  return (nodes || []).map((node) => {
    const id = String(resolveSelector(node, spec.identityField || 'id') ?? '');
    const children = resolveSelector(node, spec.childrenField || 'children') || [];
    const branch = lazy.branches.get(id);
    const canLoad = spec.lazyChildren && resolveSelector(node, spec.lazyChildren.hasChildrenField) === true;
    const open = !drilldown && expanded.has(id);
    const descendantIDs = descendants.get(id) || [];
    const modes = selectionView?.byId.get(id);
    const state = inherited?.states.get(id);
    const included = state ? state.effective === 'include' : selected.includes(id);
    const ignored = state ? state.effective === 'exclude' : excluded.includes(id);
    const leaf = spec.selectionPolicy?.leafSelection;
    const cycle = leaf?.cycleIncludeExclude === true;
    const canInclude = !selectionView || ((modes?.include || (cycle && modes?.exclude)) && (!state || state.include));
    const canExclude = !selectionView || (modes?.exclude && (!state || state.exclude));
    const label = String(resolveSelector(node, spec.labelField || 'name') ?? id);
    const selection = included || leaf && !cycle && state?.fullySelected ? drawerDirection || 'include' : ignored ? 'exclude' : null;
    const usesTargetingValueRow = targetingRows || spec.selectionMode === 'includeExclude';
    const canTargetRow = drawerDirection !== 'exclude' && canInclude;
    const canExcludeRow = drawerDirection === 'exclude' ? canInclude
      : !drawerDirection && spec.selectionMode === 'includeExclude' && canExclude;
    const mixed = state?.mixedInclude || state?.mixedExclude;
    const inheritedSelection = spec.selectionPolicy?.inheritSelection;
    // Clearing a partially selected group first preserves the existing
    // inherited selection behavior and keeps the next action accurate.
    const nextMode = cycle ? state?.next : inheritedSelection && mixed && !selection ? null : undefined;
    const canChange = leaf ? state?.include === true
      : inheritedSelection ? Boolean(canTargetRow || canExcludeRow) : undefined;
    const clearSide = canExcludeRow && (!canTargetRow || selection === 'exclude') ? 'exclude' : 'include';
    const selectionMark = (mode, checked) => checked && drawerDirection
      ? <StudioIcon name={mode === 'exclude' ? 'lucide:x' : 'lucide:check'}
          size={16} aria-hidden="true" className="forge-targeting-selected__mark"/> : null;
    const includeMixed = (cycle && ignored) || (!included && (state?.mixedInclude ?? (!spec.lazyChildren && descendantIDs.some(key => selected.includes(key)))));
    const includeMark = selectionMark(drawerDirection || 'include', included && !includeMixed);
    const branchControl = canLoad || (children.length > 0 && spec.collapsible !== false);
    return (
      <div key={id} className="forge-tree-editor__node" style={{'--forge-tree-depth': level}}>
        {usesTargetingValueRow ? <TargetingValueRow label={label} selection={selection}
          canTarget={canTargetRow} canExclude={canExcludeRow}
          nextMode={nextMode} canChange={canChange} mixed={mixed}
          disabled={pending || disabledIds?.has(id)} expanded={drilldown ? undefined : open}
          onExpand={branchControl ? () => onExpand(id, node) : undefined}
          onChange={next => onToggle(id, Boolean(next),
            drawerDirection ? 'include' : next ?? clearSide, inheritedSelection ? 'setMode' : undefined)}/> :
        <div className="forge-tree-editor__choice">
          {branchControl ? <Button minimal small icon={<StudioIcon name={open ? 'lucide:chevron-down' : 'lucide:chevron-right'} className="bp6-icon"/>}
            aria-label={`${open ? 'Collapse' : drilldown ? 'Open' : 'Expand'} ${label}`}
            aria-expanded={drilldown ? undefined : open} onClick={() => onExpand(id, node)}/> : null}
          <Checkbox className={includeMark ? `forge-targeting-selected forge-targeting-selected--${drawerDirection || 'include'}` : undefined}
            disabled={pending || disabledIds?.has(id) || !canInclude} checked={included}
            indeterminate={includeMixed} title={cycle && ignored ? 'Excluded' : undefined}
            data-selection={cycle ? state?.effective || (state?.mixedInclude ? 'partial' : 'none') : undefined}
            label={label} onChange={event => onToggle(id, event.currentTarget.checked, 'include')}>
            {includeMark}
          </Checkbox>
        </div>}
        {open && branch?.loading ? <div role="status">Loading children…</div> : null}
        {open && branch?.error ? <div role="alert">{branch.error} <Button small disabled={pending} onClick={() => lazy.load(node)}>Retry</Button></div> : null}
        {!drilldown && children.length && (open || (spec.collapsible === false && !canLoad)) ? <div className="forge-tree-editor__children"><TreeNodes nodes={children} spec={spec} selected={selected} excluded={excluded} onToggle={onToggle} descendants={descendants} expanded={expanded} onExpand={onExpand} selectionView={selectionView} inherited={inherited} lazy={lazy} pending={pending} disabledIds={disabledIds} drawerDirection={drawerDirection} targetingRows={targetingRows} level={level + 1}/></div> : null}
      </div>
    );
  });
}

export default function TreeEditor({container, context}) {
  useSignals();
  const inlineDirection = React.useContext(DrawerTreeChoicesContext);
  const excludeOnly = container.role === 'targeting-exclude-tree';
  const drawerDirection = excludeOnly ? 'exclude' : inlineDirection;
  const targeting = React.useContext(TargetingChoicesContext);
  const drawerTitle = React.useContext(TargetingDrawerTitleContext);
  const registerToolbar = React.useContext(TargetingDrawerToolbarContext)?.register;
  const spec = container.treeEditor || {};
  const dataContext = context.Context?.(spec.dataSourceRef || container.dataSourceRef) || context;
  const roots = dataContext?.signals?.collection?.value || EMPTY_TREE;
  const form = dataContext?.handlers?.dataSource?.getFormData?.() || dataContext?.signals?.form?.value || {};
  const sourceSelected = resolveSelector(form, spec.selectedField || 'selectedIds') || [];
  const sourceExcluded = resolveSelector(form, spec.excludedField || 'excludedIds') || [];
  const draftRows = spec.selectionPolicy?.draftRows;
  const disabledField = spec.selectionPolicy?.disabledIdsField;
  const disabledValues = disabledField ? formFieldValue(dataContext, disabledField) : null;
  const disabledIds = React.useMemo(() => treeDisabledIds(disabledValues), [disabledValues]);
  const startingSelection = React.useRef(null);
  const [selected, setSelected] = React.useState(() => sourceSelected.map(String));
  const [excluded, setExcluded] = React.useState(() => sourceExcluded.map(String));
  const [dirty, setDirty] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [pendingAll, setPendingAll] = React.useState(false);
  const [allError, setAllError] = React.useState('');
  const searchFilterField = spec.selectionPolicy?.searchFilterField;
  const searchInput = searchFilterField && dataContext?.signals?.input?.value;
  const searchControl = searchFilterField && dataContext?.signals?.control?.value;
  const remoteQuery = searchFilterField && resolveSelector(searchInput?.filter, searchFilterField);
  const searchActive = searchFilterField ? typeof remoteQuery === 'string' && remoteQuery.trim() !== '' : query.trim() !== '';
  const canActOnTree = !searchFilterField || (searchControl?.loaded === true && !searchControl.loading &&
    !searchControl.stale && !searchControl.error && !searchControl.inactive && !searchInput?.fetch && !searchInput?.refresh);
  const lazy = useTreeEditorChildren(spec, context, dataContext, roots, query);
  const {nodes} = lazy;
  const {descendants, initiallyExpanded} = React.useMemo(() => {
    const result = new Map();
    const open = new Set();
    const inheritSelection = spec.selectionPolicy?.inheritSelection;
    const visit = (items, depth) => (items || []).flatMap((node) => {
      const id = String(resolveSelector(node, spec.identityField || 'id') ?? '');
      const children = resolveSelector(node, spec.childrenField || 'children') || [];
      const shouldExpand = spec.initialExpandedField
        ? resolveSelector(node, spec.initialExpandedField) === true
        : depth < Number(spec.defaultExpandedDepth || 1);
      if (shouldExpand) open.add(id);
      const nested = visit(children, depth + 1);
      result.set(id, inheritSelection ? [] : nested.map((entry) => entry.id));
      if (inheritSelection) return [];
      return [{id}, ...nested];
    });
    visit(nodes, 0);
    return {descendants: result, initiallyExpanded: open};
  }, [nodes, spec.childrenField, spec.identityField, spec.defaultExpandedDepth, spec.initialExpandedField, spec.selectionPolicy?.inheritSelection]);
  const [expanded, setExpanded] = React.useState(initiallyExpanded);
  const followExpansion = spec.selectionPolicy?.openedBranchesOnly === true && !spec.lazyChildren;
  const rootParameters = followExpansion ? dataContext?.signals?.input?.value?.parameters : null;
  const expansionScope = React.useMemo(() => followExpansion ? {
    initial: query.trim() || spec.collapsible === false ? new Set(descendants.keys()) : initiallyExpanded,
  } : null, [followExpansion, initiallyExpanded, descendants, query, spec.collapsible, remoteQuery, rootParameters, dataContext]);
  React.useEffect(() => {
    if (!spec.lazyChildren) setExpanded(expansionScope?.initial || initiallyExpanded);
  }, [initiallyExpanded, expansionScope, spec.lazyChildren]);
  React.useEffect(() => { if (spec.lazyChildren) setExpanded(new Set()); }, [lazy.scope, spec.lazyChildren]);
  const [visits, setVisits] = React.useState(null);
  const openedBranches = followExpansion
    ? (visits?.scope === expansionScope ? visits.ids : expansionScope.initial) : null;
  const filteredNodes = React.useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return nodes;
    const filter = (items, parentMatches = false) => (items || []).map((node) => {
      const matches = parentMatches || matchesTreeSearch(node, spec, normalized);
      const sourceChildren = resolveSelector(node, spec.childrenField || 'children');
      if (!Array.isArray(sourceChildren)) return matches ? node : null;
      const children = filter(sourceChildren, Boolean(spec.lazyChildren && matches));
      return matches || children.length ? setSelector(node, spec.childrenField || 'children', children) : null;
    }).filter(Boolean);
    return filter(nodes);
  }, [nodes, query, spec.childrenField, spec.labelField, spec.searchFields, spec.lazyChildren]);
  const leafPolicy = spec.selectionPolicy?.leafSelection;
  const cycle = leafPolicy?.cycleIncludeExclude === true;
  const fullSelectionView = React.useMemo(() => spec.selectionPolicy?.inheritSelection || leafPolicy
    ? treeSelectionView(nodes, spec, dataContext, '', openedBranches) : null, [nodes, spec, dataContext, leafPolicy, openedBranches]);
  const leafIndex = React.useMemo(() => leafPolicy ? leafSelectionIndex(fullSelectionView, cycle) : null, [leafPolicy, fullSelectionView, cycle]);
  const selectionView = React.useMemo(() => spec.selectionPolicy
    ? (!query.trim() && fullSelectionView) || treeSelectionView(filteredNodes, spec, dataContext, query, openedBranches) : null,
  [filteredNodes, spec, dataContext, query, fullSelectionView, openedBranches]);
  const inherited = React.useMemo(() => fullSelectionView && {
    view: fullSelectionView,
    states: cycle ? leafCycleStates(leafIndex, selected, excluded, disabledIds)
      : leafIndex ? leafTreeSelection(leafIndex, selected, disabledIds) : inheritedTreeSelection(fullSelectionView, selected, excluded),
  }, [fullSelectionView, leafIndex, selected, excluded, disabledIds, cycle]);
  React.useEffect(() => { if (!followExpansion && !spec.lazyChildren && query.trim()) setExpanded(new Set(descendants.keys())); }, [query, descendants, spec.lazyChildren, followExpansion]);
  const sourceSignature = JSON.stringify([sourceSelected, sourceExcluded]);
  React.useEffect(() => {
    if (dirty) return;
    setSelected(sourceSelected.map(String));
    setExcluded(sourceExcluded.map(String));
    startingSelection.current = {
      selected: sourceSelected.map(String),
      excluded: sourceExcluded.map(String),
      ...(draftRows?.field && {rows: resolveSelector(form, draftRows.field)}),
    };
  }, [dirty, sourceSignature, draftRows?.field]);
  const publishSelection = (values, restoreRows = false, view = fullSelectionView || selectionView) => {
    values = protectTreeSelection(values, selected, excluded, disabledIds);
    setSelected(values.selected);
    setExcluded(values.excluded);
    if (!spec.selectionPolicy?.bindDraft) return;
    const handler = dataContext?.handlers?.dataSource;
    const draft = handler?.getFormData?.() || {};
    const withIncluded = setSelector(draft, spec.selectedField || 'selectedIds', values.selected);
    const selection = setSelector(withIncluded, spec.excludedField || 'excludedIds', values.excluded);
    const next = draftRows?.field && draftRows.projection?.length
      ? setSelector(selection, draftRows.field, restoreRows && !disabledIds?.size ? values.rows || []
        : projectTreeDraftRows(view, values, resolveSelector(draft, draftRows.field), draftRows.projection))
      : selection;
    handler?.setEditedFormData?.({values: next});
  };
  const actOnShown = action => {
    if (pendingAll || !canActOnTree) return;
    setDirty(true);
    publishSelection(updateTreeSelection(selectionView, selected, excluded, action, inherited, disabledIds));
  };
  const actOnAll = async side => {
    if (pendingAll || !canActOnTree) return;
    setAllError('');
    if (!side) {
      setDirty(true);
      publishSelection({selected: [], excluded: []});
      return;
    }
    let view = selectionView;
    if (spec.lazyChildren) {
      setPendingAll(true);
      try {
        const complete = await completeTreeSelection(filteredNodes, view, spec, dataContext, query, side, lazy.load);
        if (!lazy.isCurrent()) return;
        if (disabledField) {
          const current = treeDisabledIds(formFieldValue(dataContext, disabledField));
          if ((current?.size || 0) !== (disabledIds?.size || 0) || [...(current || [])].some(id => !disabledIds?.has(id))) return;
        }
        if (!complete) {
          const failure = [...lazy.branches.values()].find(branch => branch.error);
          setAllError(failure?.error || 'Could not load all targeting values.');
          return;
        }
        view = treeSelectionView(complete, spec, dataContext, query);
      } finally {
        setPendingAll(false);
      }
    }
    setDirty(true);
    publishSelection(setAllTreeSelection(view, selected, excluded, side, disabledIds, cycle), false, view);
  };
  const toggle = (id, checked, mode, kind) => {
    if (disabledIds?.has(id)) return;
    if (cycle) {
      const mode = selectionView.byId.get(id);
      if (!mode?.include && !mode?.exclude) return;
      setDirty(true);
      publishSelection(cycleLeafTreeSelection(inherited.states.get(id), selected, excluded));
      return;
    }
    if (leafPolicy) {
      if (!selectionView.byId.get(id)?.include) return;
      setDirty(true);
      publishSelection({selected: updateLeafTreeSelection(inherited.states, selected, {id, checked, mode}), excluded: []});
      return;
    }
    if (selectionView) {
      actOnShown({id, checked, mode, kind});
      return;
    }
    setDirty(true);
    if (mode === 'exclude') {
      setExcluded((current) => toggleTreeSelection(nodes, current, id, checked, spec));
      if (checked) setSelected((current) => toggleTreeSelection(nodes, current, id, false, spec));
    } else {
      setSelected((current) => toggleTreeSelection(nodes, current, id, checked, spec));
      if (checked) setExcluded((current) => toggleTreeSelection(nodes, current, id, false, spec));
    }
  };
  const reset = () => {
    const initial = spec.selectionPolicy?.bindDraft && startingSelection.current;
    publishSelection(initial || {selected: sourceSelected.map(String), excluded: sourceExcluded.map(String)}, Boolean(initial));
    setDirty(false);
  };
  const hasShownSelection = selectionView && [...selected, ...excluded].some(id => !disabledIds?.has(id) && selectionView.byId.has(id));
  const hasSelectableShown = selectionView && [...selectionView.byId.values()].some(node => !disabledIds?.has(node.id) && (node.include || node.exclude));
  const visitBranch = (id, node) => {
    if (openedBranches && !openedBranches.has(id)) {
      setVisits({scope: expansionScope, ids: new Set([...openedBranches, id])});
    }
    lazy.load(node);
  };
  const toggleExpanded = (id, node) => {
    if (pendingAll) return;
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else {
      next.add(id);
      visitBranch(id, node);
    }
    setExpanded(next);
  };
  const targetingRows = container.role === 'targeting-value-tree' || excludeOnly;
  const drilldown = targetingRows && spec.collapsible !== false;
  const findBranch = (rows, id) => {
    const record = rows.find(row => String(resolveSelector(row, spec.identityField || 'id') ?? '') === id);
    if (!record) return undefined;
    const children = resolveSelector(record, spec.childrenField || 'children');
    const canLoad = spec.lazyChildren && resolveSelector(record, spec.lazyChildren.hasChildrenField) === true;
    if (!canLoad && !Array.isArray(children)) return undefined;
    return {id, label: String(resolveSelector(record, spec.labelField || 'name') ?? id),
      children: Array.isArray(children) ? children : EMPTY_TREE, record};
  };
  const navigation = useTargetingChoiceNavigation(drilldown && !targeting ? nodes : EMPTY_TREE, findBranch, spec.lazyChildren ? lazy.scope : undefined);
  const {current, heading, levels, navigate} = navigation;
  const path = levels.map(level => level.id);
  const visibleInSearch = current && query.trim() ? resolveTargetingChoicePath(filteredNodes, path, findBranch) : null;
  const visibleNodes = visibleInSearch ? (visibleInSearch.levels.length === levels.length ? visibleInSearch.visible : EMPTY_TREE)
    : current ? navigation.visible : filteredNodes;
  const currentLoad = current && lazy.branches.get(current.id);
  const openTargetingGroup = (id, node) => {
    if (pendingAll) return;
    visitBranch(id, node);
    navigate([...path, id]);
  };
  const allActions = (!leafPolicy || cycle) && spec.selectionPolicy?.allActions === true;
  const canExcludeAll = spec.selectionMode === 'includeExclude';
  const canTargetAll = canActOnTree && !pendingAll && filteredNodes.length > 0;
  const canClearAll = canActOnTree && !pendingAll &&
    [...selected, ...excluded].some(id => !disabledIds?.has(id));
  // Bulk actions follow the rows available at this level.
  const scopedView = targetingRows && !targeting && spec.selectionPolicy
    ? (!current ? selectionView : treeSelectionView(visibleNodes, spec, dataContext, query, openedBranches))
    : null;
  const visibleChildren = node => !drilldown && (expanded.has(node.id) || spec.collapsible === false)
    ? node.children : EMPTY_TREE;
  const bulkOptions = {disabled: disabledIds, inherited, leafPolicy, cycle};
  const scope = (nodes, mode, ids) => {
    for (const node of nodes) {
      if (canBulkEditTreeNode(node, mode, bulkOptions)) {
        if (leafPolicy && node.category) {
          for (const leaf of inherited.states.get(node.id)?.leaves || EMPTY_TREE) {
            if (canBulkEditTreeNode(leaf, mode, bulkOptions)) ids.add(leaf.id);
          }
        } else {
          ids.add(node.id);
        }
      }
      scope(visibleChildren(node), mode, ids);
    }
    return ids;
  };
  const scopedTargets = scope(scopedView?.roots || EMPTY_TREE, 'include', new Set());
  const scopedExclusions = canExcludeAll && drawerDirection !== 'exclude'
    ? scope(scopedView?.roots || EMPTY_TREE, 'exclude', new Set()) : new Set();
  const canClearSelection = selected.some(id => scopedTargets.has(id)) || excluded.some(id => scopedExclusions.has(id));
  const applyScoped = (mode, candidates = []) => {
    setAllError('');
    setDirty(true);
    if (!mode) {
      publishSelection({
        selected: selected.filter(id => !scopedTargets.has(id)),
        excluded: excluded.filter(id => !scopedExclusions.has(id)),
      });
      return;
    }
    if (leafPolicy) {
      const ids = new Set(candidates.map(node => node.id));
      const targets = selected.filter(id => !ids.has(id));
      const exclusions = excluded.filter(id => !ids.has(id));
      (mode === 'include' ? targets : exclusions).push(...ids);
      publishSelection({selected: targets, excluded: exclusions});
      return;
    }
    const existing = new Set(mode === 'include' ? selected : excluded);
    const nodes = candidates.filter(node => !existing.has(node.id));
    publishSelection(updateTreeSelection(scopedView, selected, excluded, {kind: 'setShown', mode, nodes}, inherited, disabledIds));
  };
  const hasBulkActions = allActions || spec.selectionPolicy?.shownActions === true;
  const canBulkEdit = targetingRows && !targeting && hasBulkActions && canActOnTree && !pendingAll &&
    !currentLoad?.loading && !currentLoad?.error;
  const bulkSide = mode => {
    if (!canBulkEdit || !scopedView) return undefined;
    const candidates = treeBulkCandidates(scopedView, mode, bulkOptions, visibleChildren);
    return candidates.length ? () => applyScoped(mode, candidates) : undefined;
  };
  const bulkActions = {
    clear: canBulkEdit && canClearSelection ? () => applyScoped() : undefined,
    include: drawerDirection !== 'exclude' ? bulkSide('include') : undefined,
    exclude: drawerDirection === 'exclude' ? bulkSide('include') : canExcludeAll ? bulkSide('exclude') : undefined,
  };
  const hostedToolbar = targetingRows && !targeting ? registerToolbar : null;
  useTargetingDrawerToolbar(hostedToolbar, bulkActions);

  const stageRows = React.useRef(null);
  stageRows.current = (rows, side, seed) => {
    if (!draftRows || !canActOnTree || rows.some(row => !row.allowed[side])) throw new Error('The targeting values are not ready.');
    const ids = rows.map(row => row.id);
    const view = {byId: new Map(rows.map(row => [row.id, {row: row.record}]))};
    const next = setSelector(seed ? {...form, ...seed} : form, spec.selectedField || 'selectedIds',
      [...new Set([...(seed?.appliedFamilies || []), ...ids])]);
    dataContext.handlers.dataSource.setEditedFormData?.({
      values: setSelector(next, draftRows.field, projectTreeDraftRows(view,
        {selected: ids, excluded: []}, [], draftRows.projection)),
    });
  };
  React.useLayoutEffect(() => {
    if (targeting) return targeting.registerStage((rows, side, seed) => stageRows.current(rows, side, seed));
  }, [targeting]);
  if (targeting) {
    const views = Object.fromEntries(targeting.allowed.map(side => [side, targeting.treeSpecs
      ? treeSelectionView(filteredNodes, targeting.treeSpecs[side], dataContext, query.trim()) : selectionView]));
    const choiceRows = items => (items || []).map(node => {
      const id = String(resolveSelector(node, spec.identityField || 'id') ?? '');
      const name = String(resolveSelector(node, spec.labelField || 'name') ?? id);
      const children = choiceRows(resolveSelector(node, spec.childrenField || 'children'));
      const branch = lazy.branches.get(id);
      const aliases = Array.isArray(node.siteIds) && node.siteIds.length ? node.siteIds : [id];
      return {
        id, label: name, record: node, children,
        selection: aliases.map(value => ({...node, id: value, value, label: name})),
        branch: Boolean(children.length || (spec.lazyChildren && resolveSelector(node, spec.lazyChildren.hasChildrenField) === true)),
        loading: branch?.loading, error: branch?.error,
        allowed: Object.fromEntries(targeting.allowed.map(side => [side,
          canActOnTree && !(targeting.seeds?.[side]?.appliedFamilies?.includes(id) ?? disabledIds?.has(id))
          && views[side]?.byId.get(id)?.include === true])),
      };
    });
    return <TargetingChoiceList choices={targeting} rows={choiceRows(filteredNodes)}
      pending={!canActOnTree && !searchControl?.error}
      error={searchControl?.error && 'Could not load targeting values.'}
      retry={() => dataContext.handlers.dataSource.fetchCollection?.({})}
      expand={row => lazy.load(row.record)}/>;
  }
  const isEmpty = !nodes.length;
  if (isEmpty && !allActions && !targetingRows) return <EmptyState icon="lucide:git-compare" title={spec.emptyMessage || 'No options available'}/>;
  const SearchField = targetingRows ? TextInput : InputGroup;
  const search = !searchFilterField && spec.searchable !== false ? <SearchField leftIcon={<StudioIcon name="lucide:search" className="bp6-icon"/>}
    type={targetingRows ? 'search' : undefined} data-forge-part={targetingRows ? 'input' : undefined}
    value={query} onChange={value => setQuery(targetingRows ? value : value.currentTarget.value)} placeholder="Search options" aria-label="Search tree options"/> : null;
  const inputLabel = drilldown ? dataContext.signals?.input?.value?.parameters?.Label : undefined;
  const breadcrumbTitle = typeof inputLabel === 'string' && inputLabel.trim() ? inputLabel : drawerTitle || container.title || 'All values';
  const values = currentLoad?.loading ? <div role="status">Loading targeting values…</div>
    : currentLoad?.error ? <div role="alert">{currentLoad.error}
      <Button small onClick={() => lazy.load(current.record)}>Retry</Button>
    </div>
    : !visibleNodes.length && (isEmpty || drilldown) ? <EmptyState icon="lucide:git-compare" title={spec.emptyMessage || 'No options available'}/>
    : <div className="forge-tree-editor__nodes"><TreeNodes nodes={visibleNodes} spec={spec} selected={selected} excluded={excluded}
      onToggle={toggle} descendants={descendants} expanded={expanded} onExpand={drilldown ? openTargetingGroup : toggleExpanded}
      selectionView={selectionView} inherited={inherited} lazy={lazy} pending={pendingAll} disabledIds={disabledIds}
      drawerDirection={drawerDirection} targetingRows={targetingRows} drilldown={drilldown}/></div>;
  return (
    <div className="forge-tree-editor" data-forge-primitive="treeEditor">
      {targetingRows && !hostedToolbar ? <TargetingDrawerToolbar search={search} actions={bulkActions}/> : search}
      {allActions && !targetingRows ? <div className="forge-tree-editor__actions">
        <Button disabled={!canClearAll} onClick={() => actOnAll()}>Clear All</Button>
        <Button disabled={!canTargetAll} onClick={() => actOnAll('include')}>Target All</Button>
        {canExcludeAll && <Button disabled={!canTargetAll} onClick={() => actOnAll('exclude')}>Exclude All</Button>}
      </div> : null}
      {pendingAll ? <div role="status">Loading targeting values…</div> : null}
      {allError ? <div role="alert">{allError}</div> : null}
      {!targetingRows && !leafPolicy && !current && spec.selectionPolicy?.shownActions ? <div className="forge-tree-editor__actions">
        <Button disabled={!canActOnTree || !hasShownSelection} onClick={() => actOnShown({kind: 'clearShown'})}>Clear All Shown</Button>
        <Button disabled={!canActOnTree || !searchActive || !hasSelectableShown} onClick={() => actOnShown({kind: 'selectShown'})}>Select All Shown</Button>
      </div> : null}
      {drilldown ? <div ref={heading} tabIndex={-1} aria-label={current?.label || 'Targeting values'}>
        <TargetingChoiceBreadcrumb title={breadcrumbTitle} levels={levels} navigate={navigate}/>
        {values}
      </div> : values}
      {(!targetingRows || spec.mutation) && <div className="forge-tree-editor__actions">
        {!targetingRows && <Button disabled={pendingAll || !dirty} onClick={reset}>Reset</Button>}
        {spec.mutation ? <MutationCommand command={{...spec.mutation, label: 'Save selection', intent: 'primary'}} context={dataContext} disabled={pendingAll || !dirty} extras={{selectedIds: selected, excludedIds: excluded}} onSettled={({status}) => { if (status === 'succeeded') setDirty(false); }}/> : null}
      </div>}
    </div>
  );
}

const EMPTY_TREE = [];
